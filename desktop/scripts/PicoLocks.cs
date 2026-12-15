// Shared by the restart helper and the standalone installer. Paths are relative
// to this exact installation, never a global list of process names to kill.
using System;
using System.IO;
using System.Management;
using System.Collections.Generic;
using System.Threading;

internal sealed class PicoLocks {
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
