// Builds with the Windows .NET Framework C# compiler. All file names and
// switches are local constants. The helper never accepts a remote command.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Management;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal static class PicoUpdate {
    static string Env(string name) { return Environment.GetEnvironmentVariable("PICO_UPD_"+name); }
    static bool Same(string a,string b) { return String.Equals(a,b,StringComparison.OrdinalIgnoreCase); }
    static void Reply(string value) { Console.Out.WriteLine(value);Console.Out.Flush(); }
    static bool InUse(string rt,int parentId) {
        const string query="SELECT ProcessId, ParentProcessId, ExecutablePath FROM Win32_Process";
        using(var finder=new ManagementObjectSearcher(query))
        using(var results=finder.Get()){
            foreach(ManagementObject proc in results){
                var image=proc["ExecutablePath"] as string;
                if(String.IsNullOrEmpty(image)||!image.StartsWith(rt,StringComparison.OrdinalIgnoreCase))continue;
                if(parentId>0 && Convert.ToInt32(proc["ParentProcessId"])==parentId)continue;
                return true;
            }
        }
        return false;
    }
    static Process Run(string file,string args,bool hidden) {
        var info=new ProcessStartInfo(file,args);
        info.WorkingDirectory=Path.GetDirectoryName(file);
        info.UseShellExecute=false;
        info.CreateNoWindow=hidden;
        if(hidden)info.WindowStyle=ProcessWindowStyle.Hidden;
        // The new client must not inherit handoff parameters from this one.
        foreach(var key in new[]{"HOME","BOOT","ROOT","VERSION","SHA","PID"})info.EnvironmentVariables.Remove("PICO_UPD_"+key);
        return Process.Start(info);
    }
    static string Hex(byte[] value) { return BitConverter.ToString(value).Replace("-","").ToLowerInvariant(); }
    static bool SafePath(string path) {
        return !String.IsNullOrEmpty(path)&&path.IndexOfAny(new[]{'"','\n','\r'})<0&&Same(Path.GetFullPath(path),path);
    }
    static int Main() {
        bool ready=false;
        try{
            string root=Env("ROOT"),home=Env("HOME"),boot=Env("BOOT")??Env("HOME"),v=Env("VERSION"),expected=Env("SHA");
            int pid=Int32.Parse(Env("PID"),CultureInfo.InvariantCulture);
            if(!SafePath(root)||!SafePath(home)||!SafePath(boot)||root.Length>76||!Regex.IsMatch(v,@"^\d{1,5}\.\d{1,5}\.\d{1,5}$")||
                !Regex.IsMatch(expected,@"^[0-9a-f]{64}$"))return 10;
            string app=Path.Combine(root,"app"),exe=Path.Combine(app,"Pico.exe"),rt=Path.Combine(app,"rt")+Path.DirectorySeparatorChar;
            string cache=Path.Combine(home,"updates"),setup=Path.Combine(cache,"Pico-"+v+"-Windows-x64-Setup.exe");
            if(!Same(Path.GetDirectoryName(typeof(PicoUpdate).Assembly.Location),cache))return 11;
            foreach(string path in new[]{app,cache,setup}){
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)return 11;
            }
            string ini=File.ReadAllText(Path.Combine(app,".pico.ini"));
            if(!Regex.IsMatch(ini,@"(?m)^id=io\.pico\.qa\.desktop\r?$"))return 11;
            bool isolated=Regex.IsMatch(ini,@"(?mi)^isolated=yes\r?$");
            using(Process current=Process.GetProcessById(pid))
            using(FileStream stream=File.Open(setup,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(SHA256 sha=SHA256.Create()){
                // Retain the handle across exit. Do not reopen a possibly recycled PID.
                if(current.Handle==IntPtr.Zero||!Same(current.MainModule.FileName,exe)||!Same(Hex(sha.ComputeHash(stream)),expected)){
                    Reply("CHANGED");return 12;
                }
                if(InUse(rt,pid)){Reply("BUSY");return 13;}
                ready=true;
                Reply("READY");
                if(Console.In.ReadLine()!="INSTALL")return 14;
                if(!current.WaitForExit(45000))return 15;
                try {
                    int retries=12;
                    while(InUse(rt,0)){
                        if(--retries==0)return 16;
                        Thread.Sleep(600);
                    }
                    string args=(isolated?"/S /NOICONS ":"/PICOUPDATE ")+"/D="+root;
                    using(Process install=Run(setup,args,isolated)){
                        install.WaitForExit();
                        return install.ExitCode;
                    }
                } finally {
                    stream.Dispose();
                    if(File.Exists(exe)){
                        string args=isolated?"--user-data-dir=\""+boot+"\"":"";
                        using(Process appProcess=Run(exe,args,isolated)){}
                    }
                }
            }
        }catch(Exception){
            if(!ready)try{Reply("ERROR");}catch(IOException){}
            return 19;
        }
    }
}
