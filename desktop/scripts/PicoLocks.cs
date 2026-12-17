// Shared by the restart helper and the standalone installer. Paths are relative
// to this exact installation, never a global list of process names to kill.
using System;
using System.IO;
using System.Diagnostics;
using System.Text;
using System.Management;
using System.Collections.Generic;
using System.Threading;

internal sealed class PicoLocks {
    // Use a current-user installation marker, not a list of process names.
    // Only the signed installers create the marker. A new Pico checks it
    // before opening the main window; a running Pico saves its own tasks.
    public sealed class Gate : IDisposable {
        readonly FileStream marker;
        readonly string app;
        readonly int session;
        static readonly string[] oldHud={@"rt\Agent HUD\Agent HUD.exe",@"rt\Agent HUD\agent-hud-engine.exe",@"rt\Agent HUD\agent-hud-mcp.exe"};
        public bool Pausing;
        public Gate(string path) {
            app=Path.GetFullPath(path);
            using(var self=Process.GetCurrentProcess()){
                session=self.SessionId;
                var bytes=Encoding.ASCII.GetBytes("PICO1 "+self.Id+" "+Guid.NewGuid().ToString("N")+" 0");
                marker=new FileStream(Path.Combine(Path.GetDirectoryName(app),".pico-updating"),
                    FileMode.CreateNew,FileAccess.ReadWrite,FileShare.ReadWrite|FileShare.Delete,1,FileOptions.DeleteOnClose);
                try{marker.Write(bytes,0,bytes.Length);marker.Flush(true);}
                catch{marker.Dispose();throw;}
            }
        }
        public void Dispose(){marker.Dispose();}
        int State(){marker.Seek(-1,SeekOrigin.End);return marker.ReadByte()-48;}
        static bool Exact(Process proc,string image){
            try{
                if(proc.Handle==IntPtr.Zero||proc.HasExited||
                   !String.Equals(proc.MainModule.FileName,image,StringComparison.OrdinalIgnoreCase))return false;
                if((File.GetAttributes(image)&FileAttributes.ReparsePoint)!=0)return false;
                for(var parent=Directory.GetParent(image);parent!=null;parent=parent.Parent)
                    if((parent.Attributes&FileAttributes.ReparsePoint)!=0)return false;
                return true;
            }catch{return false;}
        }
        static bool IndependentHud(string image,string exe){
            if(String.IsNullOrEmpty(image)||!Path.IsPathRooted(image))return false;
            // Legacy Pico may have started a separately installed dashboard.
            // It owns no files under this installation and must stay running.
            string dir=Path.GetDirectoryName(image);
            return String.Equals(Path.GetFileName(image),"Agent HUD.exe",StringComparison.OrdinalIgnoreCase)
                &&String.Equals(Path.GetFileName(dir),"Agent HUD",StringComparison.OrdinalIgnoreCase)
                &&!image.StartsWith(Path.GetDirectoryName(exe)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
        }
        static bool Working(int pid,string exe){
            // Legacy builds cannot acknowledge a task pause. Never force their
            // parent to exit while an active script or IDE worker is attached.
            using(var finder=new ManagementObjectSearcher("SELECT ExecutablePath FROM Win32_Process WHERE ParentProcessId="+pid))
            using(var rows=finder.Get())foreach(ManagementObject row in rows){
                string image=row["ExecutablePath"] as string;
                if(String.Equals(image,exe,StringComparison.OrdinalIgnoreCase))continue;
                if(String.Equals(image,Path.Combine(Path.GetDirectoryName(exe),oldHud[0]),StringComparison.OrdinalIgnoreCase))continue;
                if(IndependentHud(image,exe))continue;
                return true;
            }
            return false;
        }
        // Process enumeration has no parent-before-renderer ordering. Check
        // the whole legacy installation before stopping even one renderer.
        bool LegacyBusy(){
            string exe=Path.Combine(app,"Pico.exe");
            bool busy=false;
            foreach(Process proc in Process.GetProcessesByName("Pico"))using(proc){
                try{
                    if(!busy&&proc.SessionId==session&&Exact(proc,exe)&&Working(proc.Id,exe))busy=true;
                }catch(InvalidOperationException){}
            }
            return busy;
        }
        static bool WaitIdle(Process proc,string image){
            for(int i=0;!proc.HasExited&&Working(proc.Id,image);i++){
                if(i>=40)return false;
                Thread.Sleep(240);
            }
            return true;
        }
        void Stop(string relative,bool desktop,bool handshake){
            string image=Path.Combine(app,relative);
            if(!File.Exists(image))return;
            foreach(Process proc in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(image)))using(proc){
                try{
                    if(proc.SessionId!=session||!Exact(proc,image))continue;
                    if(desktop&&handshake){
                        var elapsed=Stopwatch.StartNew();
                        while(!proc.WaitForExit(170)){
                            int state=State();
                            if(state==1)break;
                            if(state==2||elapsed.ElapsedMilliseconds>135000){Pausing=true;return;}
                        }
                        if(proc.HasExited||proc.WaitForExit(5500))continue;
                    }else if(desktop){
                        // A tray window often handles close by hiding. Wait for
                        // outstanding probes, then close only a verified idle build.
                        if(!WaitIdle(proc,image)){Pausing=true;return;}
                        if(proc.HasExited)continue;
                        if(proc.MainWindowHandle!=IntPtr.Zero)proc.CloseMainWindow();
                        if(proc.WaitForExit(950))continue;
                        if(!WaitIdle(proc,image)){Pausing=true;return;}
                    }
                    if(!Exact(proc,image))continue;
                    proc.Kill();
                    proc.WaitForExit(4500);
                }catch(InvalidOperationException){/* Already gone. Re-scan below. */}
                catch(System.ComponentModel.Win32Exception){/* Let inspection name the actual remaining owner. */}
            }
        }
        public PicoLocks Drain(){
            bool handoff=File.Exists(Path.Combine(app,@"resources\app\main\install-handoff.mjs"));
            if(!handoff){
                for(int i=0;LegacyBusy();i++){
                    if(i>=40){Pausing=true;return new PicoLocks{Blocker="Pico"};}
                    Thread.Sleep(240);
                }
            }
            Stop("Pico.exe",true,handoff);
            if(Pausing)return new PicoLocks{Blocker="Pico"};
            // Removed in 1.1.0. Never terminate a separately installed HUD,
            // a desktop Codex session, a browser, or arbitrary Node processes.
            foreach(string file in oldHud)Stop(file,false,false);
            var result=Check(app,false);
            string legacy;
            if(result.Keep.TryGetValue("hud",out legacy))result.Blocker=legacy;
            return result;
        }
    }
    public string Blocker;
    public readonly Dictionary<string,string> Keep=new Dictionary<string,string>();
    static string Group(string path){
        switch(path.ToLowerInvariant()){
            case @"rt\node\node.exe":return "node";
            case @"rt\agent hud\agent hud.exe":
            case @"rt\agent hud\agent-hud-mcp.exe":
            case @"rt\agent hud\agent-hud-engine.exe":return "hud";
            case @"rt\android\platform-tools\adb.exe":return "android";
            case @"rt\ios\ios.exe":return "ios";
            default:return null;
        }
    }
    static string Label(string path,string group) {
        switch(group){
            case "node":return "Node";
            case "hud":return "Pico HUD";
            case "android":return "ADB";
            case "ios":return "iOS";
        }
        switch(Path.GetFileName(path).ToLowerInvariant()){
            case "pico.exe":return "Pico";
            case "python.exe":return "Python";
            case "git.exe":return "Git";
            case "java.exe":return "Java";
            case "codex.exe":return "Codex";
            default:return "Pico runtime";
        }
    }
    static PicoLocks Inspect(string app,bool runtimeOnly) {
        var result=new PicoLocks();
        string root=Path.GetFullPath(app)+Path.DirectorySeparatorChar;
        using(var finder=new ManagementObjectSearcher("SELECT ProcessId, ExecutablePath FROM Win32_Process"))
        using(var results=finder.Get())foreach(ManagementObject proc in results){
            string image=proc["ExecutablePath"] as string;
            if(String.IsNullOrEmpty(image)||!image.StartsWith(root,StringComparison.OrdinalIgnoreCase))continue;
            string path=image.Substring(root.Length);
            if(runtimeOnly&&!path.StartsWith(@"rt\",StringComparison.OrdinalIgnoreCase))continue;
            string group=Group(path);
            string owner=Label(path,group)+" (PID "+Convert.ToUInt32(proc["ProcessId"])+")";
            if(group==null){result.Blocker=owner;return result;}
            // The signed delta worker compares the entire subtree before reuse.
            if(!result.Keep.ContainsKey(group))result.Keep.Add(group,owner);
        }
        return result;
    }
    public static PicoLocks Check(string app,bool runtimeOnly) {
        for(int n=0;;n++){
            PicoLocks snapshot=Inspect(app,runtimeOnly);
            if(snapshot.Blocker==null||n>=8)return snapshot;
            Thread.Sleep(350);
        }
    }
}
