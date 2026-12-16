// This program is the entry point for older releases and for a one-time manual
// upgrade. It uses a pinned copy of Pico's installed Node runtime, never PATH.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
[assembly:AssemblyTitle("Pico 增量更新")]
[assembly:AssemblyProduct("Pico")]
[assembly:AssemblyVersion("__VERSION__.0")]
internal static class PicoPatch {
    const string Key=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PicoQADesktop";
    const string Target="__VERSION__";
    const string NodeHash="__NODEHASH__";
    static string failure="verify";
    static Form window;
    static Label detail;
    static ProgressBar bar;
    static string Hex(byte[] bytes){return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();}
    static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static void CheckPath(string path){
        if(String.IsNullOrEmpty(path)||path.Length<4||!Same(Path.GetFullPath(path),path)||path.IndexOfAny(new[]{'"','\n','\r'})>=0||
           !Regex.IsMatch(path,@"^[A-Za-z]:\\")||!Directory.Exists(path))throw new InvalidOperationException();
        for(var next=new DirectoryInfo(path);next!=null;next=next.Parent)
            if((next.Attributes&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException();
    }
    static void ShowStatus(){
        Application.EnableVisualStyles();
        window=new Form{Text="Pico",ClientSize=new Size(432,147),BackColor=Color.FromArgb(24,25,28),
            ForeColor=Color.White,FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterScreen,
            ControlBox=false,ShowInTaskbar=true,AutoScaleMode=AutoScaleMode.Dpi};
        var title=new Label{Text="正在更新 Pico  ·  "+Target,Location=new Point(24,21),Size=new Size(380,32),
            Font=new Font("Microsoft YaHei UI",13,FontStyle.Bold)};
        detail=new Label{Text="正在准备更新…",Location=new Point(24,62),Size=new Size(380,24),
            Font=new Font("Microsoft YaHei UI",9),ForeColor=Color.FromArgb(192,196,204)};
        bar=new ProgressBar{Location=new Point(24,101),Size=new Size(384,10),Minimum=0,Maximum=100};
        window.Controls.Add(title);window.Controls.Add(detail);window.Controls.Add(bar);
        window.Show();Application.DoEvents();
    }
    static string Message(string reason){
        switch(reason){
          case "parallel":return "已有安装程序正在更新此目录。完成后会自动释放，请勿重复启动。";
          case "permission":return "Windows 不允许写入安装目录。请检查当前用户的修改权限和安全软件记录。";
          case "working":return "当前任务或设备尚未释放，安装已停止。请先在 Pico 任务中心检查保存状态。";
          case "rollback":return "Windows 未能还原安装文件。已保留新旧目录，请保留现场并联系维护人员。";
          case "busy":
            if(!String.IsNullOrEmpty(held))return held.StartsWith("Pico (PID ")?
                "请在系统托盘中退出 "+held+"，再运行此升级程序。任务和设置会保留。":
                held+" 仍在使用需要替换的文件。请保存工作并在原入口结束该操作，再重新打开升级程序。";
            return "Pico 已退出并自动重试，仍有文件被占用。已保留原版本，请检查其他正在使用此安装目录的程序。";
          case "network":return "无法下载所需文件。请检查网络和代理，重新打开更新程序可继续下载。";
          case "space":return "磁盘空间不足，请清理可用空间后再试。";
          case "location":return "未找到可升级的 Pico。首次安装请下载 Windows x64 完整安装包（Full.exe）。";
          case "current":return "已安装相同或更高版本，无需重复更新。";
          case "runtime":return "无法验证当前安装的运行组件。请从 Pico 官方发布页下载完整安装包进行修复。";
          default:return "更新未完成。请检查当前安装是否完整，重新运行更新程序。";
        }
    }
    static void Display(string line){
        if(line.StartsWith("LOCKED ")&&users!=null){users.Keep.TryGetValue(line.Substring(7),out held);return;}
        if(line.StartsWith("FAILED ")){failure=line.Split(' ')[1];return;}
        if(window==null)return;
        var p=line.Split(' ');int n;
        if(p.Length!=2||!Int32.TryParse(p[0],out n)||n<0||n>100)return;
        string message="正在准备更新";
        switch(p[1]){
            case "pause":message="正在保存进度并释放本机组件";break;
            case "compare":message="正在核对本机文件";break;
            case "download":message="仅下载变更内容";break;
            case "stage":message="正在复用已安装组件";break;
            case "verify":message="正在验证更新文件";break;
            case "replace":message="正在切换到新版本";break;
            case "finish":message="正在整理旧版本文件";break;
            case "done":message="更新完成";break;
        }
        bar.Value=Math.Max(n,bar.Value);detail.Text=message+"  ·  "+bar.Value+"%";
        Application.DoEvents();
    }
    static PicoLocks users;
    static PicoLocks.Gate gate;
    static string held;
    static bool Install(string root,string store,bool isolated){
        string app=Path.Combine(root,"app"),src=Path.Combine(app,"rt","node","node.exe");
#if FULL
        src=Path.Combine(store,"node.exe");
#endif
        CheckPath(Path.GetDirectoryName(src));
        string temp=Path.Combine(store,"patch-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);CheckPath(temp);
        string node=Path.Combine(temp,"node.exe"),script=Path.Combine(temp,"apply.cjs");
        try{
            failure="runtime";
            if((File.GetAttributes(src)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException();
            File.Copy(src,node,false);
            using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("Pico.Apply"))
            using(var output=File.Open(script,FileMode.CreateNew,FileAccess.Write,FileShare.None))resource.CopyTo(output);
            using(var locked=File.Open(node,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var code=File.Open(script,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var sha=SHA256.Create()){
                string sum=Hex(sha.ComputeHash(locked));
                if(sum!=NodeHash&&sum!="48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e")throw new InvalidOperationException();
                if(Hex(sha.ComputeHash(code))!="__SCRIPT_HASH__")throw new InvalidOperationException();
                failure="verify";
                var info=new ProcessStartInfo(node,"--no-global-search-paths \""+script+"\" \""+root+"\" \""+store+"\" "+(isolated?"isolated":"installed"));
                info.UseShellExecute=false;info.CreateNoWindow=true;info.WorkingDirectory=temp;
                info.RedirectStandardOutput=true;info.RedirectStandardError=true;info.RedirectStandardInput=true;
                info.EnvironmentVariables.Clear();
                foreach(string key in new[]{"SYSTEMROOT","WINDIR","SYSTEMDRIVE","TEMP","TMP","LOCALAPPDATA","APPDATA","USERPROFILE","LANG","OS"}){
                    string value=Environment.GetEnvironmentVariable(key);
                    if(!String.IsNullOrEmpty(value))info.EnvironmentVariables[key]=value;
                }
                info.EnvironmentVariables["PATH"]=Environment.SystemDirectory;
                info.EnvironmentVariables["UV_THREADPOOL_SIZE"]="8";
                info.EnvironmentVariables["PICO_REUSE"]=String.Join(",",users.Keep.Keys);
                info.EnvironmentVariables["PICO_GATE"]="1";
                using(var worker=Process.Start(info)){
                    var lines=new System.Collections.Concurrent.ConcurrentQueue<string>();
                    worker.OutputDataReceived+=(s,e)=>{if(e.Data!=null)lines.Enqueue(e.Data);};
                    worker.ErrorDataReceived+=(s,e)=>{};
                    worker.BeginOutputReadLine();worker.BeginErrorReadLine();
                    string line;
                    while(!worker.WaitForExit(80)){
                        while(lines.TryDequeue(out line)){
                            if(line!="RECHECK"){Display(line);continue;}
                            string reply="busy";
                            try{
                                var live=gate.Drain();
                                held=live.Blocker;
                                if(gate.Pausing)reply="working";
                                else if(held==null){
                                    reply="ok";
                                    foreach(var group in live.Keep.Keys)if(!users.Keep.ContainsKey(group)){
                                        held=live.Keep[group];reply="busy";break;
                                    }
                                }
                            }catch{reply="busy";}
                            try{worker.StandardInput.WriteLine(reply);worker.StandardInput.Flush();}catch(IOException){}
                        }
                        if(window!=null)Application.DoEvents();
                    }
                    worker.WaitForExit();
                    while(lines.TryDequeue(out line))Display(line);
                    return worker.ExitCode==0;
                }
            }
        }finally{
            try{CheckPath(temp);File.Delete(node);File.Delete(script);Directory.Delete(temp,false);}catch{}
        }
    }
    [STAThread] static int Main(string[] args){
#if FULL
        bool isolated=args.Length==2&&args[0]=="isolated";
        bool automatic=true;
#else
        bool isolated=args.Length>=3&&args[0]=="/S"&&args[1]=="/NOICONS";
        bool automatic=isolated||args.Length>=2&&args[0]=="/PICOUPDATE";
#endif
        try{
            failure="location";
            string registered=Registry.GetValue(@"HKEY_CURRENT_USER\"+Key,"InstallLocation","") as string;
#if FULL
            if(args.Length!=2||!isolated&&args[0]!="installed")throw new InvalidOperationException();
            string requested="/D="+args[1];
#else
            string requested=automatic?String.Join(" ",args,isolated?2:1,args.Length-(isolated?2:1)):"";
#endif
            if(automatic&&!requested.StartsWith("/D=")||!automatic&&args.Length!=0)throw new InvalidOperationException();
            string root=automatic?requested.Substring(3):registered;
            CheckPath(root);
            if(root.Length>76||!isolated&&!Same(root,registered)||isolated&&Same(root,registered))throw new InvalidOperationException();
            string app=Path.Combine(root,"app");CheckPath(app);
            string ini=File.ReadAllText(Path.Combine(app,".pico.ini"));
            if(!Regex.IsMatch(ini,@"(?m)^id=io\.pico\.qa\.desktop\r?$")||Regex.IsMatch(ini,@"(?im)^isolated=yes\r?$")!=isolated||
               !File.Exists(Path.Combine(root,"Uninstall.exe")))throw new InvalidOperationException();
            var prev=new Version(Regex.Match(ini,@"(?m)^version=([0-9.]+)\r?$").Groups[1].Value);
#if FULL
            string stage=Path.Combine(root,".pico-stage");CheckPath(stage);
            if(!File.Exists(Path.Combine(stage,"Pico.exe"))||prev>new Version(Target)){failure="current";throw new InvalidOperationException();}
#else
            if(prev>=new Version(Target)){failure="current";throw new InvalidOperationException();}
#endif
            failure="parallel";
            bool unique;
#if !FULL
            bool alone;
            using(var installer=new Mutex(true,@"Local\PicoDesktopImage-"+(isolated?"Isolated":"User"),out alone))
#endif
            using(var mutex=new Mutex(true,@"Local\PicoDesktopPatch-"+(isolated?"Isolated":"User"),out unique)){
                if(!unique)throw new InvalidOperationException();
#if !FULL
                if(!alone)throw new InvalidOperationException();
                if(!isolated)ShowStatus();
#endif
                Display("0 pause");
                failure="permission";
                try{gate=new PicoLocks.Gate(app);}
                catch(IOException){if(File.Exists(Path.Combine(root,".pico-updating")))failure="parallel";throw;}
                using(gate){
                    failure="busy";
                    users=gate.Drain();
                    held=users.Blocker;
                    if(gate.Pausing)failure="working";
                    if(held!=null)throw new InvalidOperationException();
                string store=automatic?Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location):
                   Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PicoUpdater","updates");
                    Directory.CreateDirectory(store);CheckPath(store);
                    if(!Install(root,store,isolated))throw new InvalidOperationException();
                }
#if !FULL
                if(!isolated)try{
                    using(var k=Registry.CurrentUser.OpenSubKey(Key,true)){
                        if(Same(k.GetValue("InstallLocation") as string,root)){
                            k.SetValue("DisplayVersion",Target);
                            k.SetValue("EstimatedSize",__KIB__,RegistryValueKind.DWord);
                        }
                    }
                }catch{}
                if(!automatic)try{
                    var info=new ProcessStartInfo(Path.Combine(app,"Pico.exe")){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(app)};
                    using(var started=Process.Start(info)){}
                }catch{}
#endif
                return 0;
            }
        }catch{
#if FULL
            Console.WriteLine(Message(failure));
#else
            if(!isolated)MessageBox.Show(Message(failure),"Pico · 更新",MessageBoxButtons.OK,MessageBoxIcon.Information);
#endif
            return 20+Array.IndexOf(new[]{"verify","location","current","runtime","busy","space","network","permission","parallel","working","rollback"},failure);
        }finally{if(window!=null)window.Dispose();}
    }
}
