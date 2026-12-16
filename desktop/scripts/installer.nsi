Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor lzma
SetCompress off
CRCCheck force
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
!addplugindir /x86-unicode "${PLUGINS}"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\PicoQADesktop"
!define MARK "io.pico.qa.desktop"
Name "Pico"
Caption "Pico 安装程序"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Pico"
InstallDirRegKey HKCU "${REG}" "InstallLocation"
BrandingText "Pico    /    ${VER}     ·     Windows x64"
VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "Pico"
VIAddVersionKey "FileDescription" "Pico 桌面测试工作台"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
VIAddVersionKey "LegalCopyright" "Pico. See third-party notices."
Icon "${APPICON}"
UninstallIcon "${APPICON}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ART}"
!define MUI_WELCOMEPAGE_TITLE "安装 Pico"
!define MUI_WELCOMEPAGE_TEXT "在桌面查看设备、进程、任务和 Agent 进度。$\r$\n$\r$\n本次安装包含测试项目、自动化运行环境与 Pico HUD。个人账号和设备将在首次打开时配置。$\r$\n$\r$\n覆盖安装时，Pico 会保存可暂停的提测，自动释放自己的运行组件。请先保存编辑中的内容。"
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择独立的应用安装目录。工作副本、个人设置和测试证据保存在用户目录中。"
!define MUI_FINISHPAGE_TITLE "Pico 安装完成"
!define MUI_FINISHPAGE_TEXT "第一次打开时，你可以选择使用内置测试项目，或接续已有工作目录。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\Pico.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 Pico"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将删除 Pico 和随附的运行环境。个人设置、仓库、工作副本和测试记录会保留。若已为 Codex 接入项目 MCP，建议先在工作台中移除接入。"
Var InApp
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipForUpdate
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipForUpdate
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipForUpdate
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var Portable
Var Previous
Var ImageMutex
Function SkipForUpdate
  StrCmp $InApp "yes" 0 +2
  Abort
FunctionEnd
Function .onInit
  SetShellVarContext current
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "需要 Windows x64。" /SD IDOK
    SetErrorLevel 10
    Abort
  ${EndIf}
  ; New installs only. Keep an existing registration or an explicit /D.
  ReadRegStr $1 HKCU "${REG}" "InstallLocation"
  StrLen $0 "$INSTDIR"
  ${If} $1 == ""
  ${AndIf} $0 > 76
  ${AndIf} $INSTDIR == "$LOCALAPPDATA\Programs\Pico"
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\Programs\Pico\app\.pico.ini"
  ${AndIfNot} ${FileExists} "$PROFILE\Pico\*.*"
    StrLen $0 "$PROFILE\Pico"
    ${If} $0 <= 76
      StrCpy $INSTDIR "$PROFILE\Pico"
    ${EndIf}
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PICOUPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $InApp "yes"
    SetAutoClose true
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "/NOICONS" $1
  ${IfNot} ${Errors}
    StrCpy $Portable "yes"
  ${EndIf}
  ClearErrors
FunctionEnd

!macro Fail code message
  SetErrorLevel ${code}
  MessageBox MB_OK|MB_ICONSTOP "${message}" /SD IDOK
  Abort
!macroend

Section "Pico" install
  AddSize ${INSTALLKIB}
  ; Own staging through cleanup, even before PicoRepair starts. A second
  ; installer must not unpack into or remove the first installer's stage.
  StrCpy $2 "User"
  ${If} $Portable == "yes"
    StrCpy $2 "Isolated"
  ${EndIf}
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\PicoDesktopImage-$2") p .r3 ?e'
  Pop $4
  StrCpy $ImageMutex $3
  ${If} $3 == 0
    !insertmacro Fail 27 "无法准备安装目录，请检查当前用户的权限。"
  ${EndIf}
  ${If} $4 == 183
    !insertmacro Fail 28 "已有安装正在进行，请保留首个安装窗口。"
  ${EndIf}
  StrLen $0 "$INSTDIR"
  ${If} $0 > 76
  ${OrIf} $0 < 4
    !insertmacro Fail 11 "请选择长度不超过 76 字符的独立安装目录。"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\app\*.*"
    ReadINIStr $0 "$INSTDIR\app\.pico.ini" "application" "id"
    ${If} $0 != "${MARK}"
      !insertmacro Fail 12 "目标 app 目录已被其他文件占用。请另选独立目录。"
    ${EndIf}
    StrCpy $Previous "yes"
  ${ElseIf} ${FileExists} "$INSTDIR\Uninstall.exe"
    !insertmacro Fail 13 "此路径已有其他卸载程序，请另选独立目录。"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\.pico-stage\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\.pico-old\*.*"
    !insertmacro Fail 14 "检测到未完成的安装。请先检查该目录中的安装暂存文件夹。"
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  DetailPrint "正在准备离线安装包…"
  File /oname=PicoRepair.exe "${REPAIR}"
  File /oname=bootstrap.7z "${BOOT7Z}"
  File /oname=payload.bin "${PAYLOAD}"
  nsis7z::ExtractWithDetails "$PLUGINSDIR\bootstrap.7z" "正在准备安装… %s"
  DetailPrint "正在安装 Pico 和本地测试工具，首次安装需要几分钟。"
  SetOutPath "$INSTDIR\.pico-stage"
  nsExec::ExecToStack '"$PLUGINSDIR\node.exe" --no-global-search-paths "$PLUGINSDIR\unpack.cjs" "$PLUGINSDIR\payload.bin" "$OUTDIR"'
  Pop $0
  Pop $1
  StrCmp $0 "0" +2
  Goto invalid
  SetOutPath "$INSTDIR\.pico-stage"
  StrCpy $0 "missing"
  StrCpy $1 "Pico / Node / Python / Git"
  DetailPrint "正在核验工作台与运行组件…"
  ${IfNot} ${FileExists} "$OUTDIR\Pico.exe"
  ${OrIfNot} ${FileExists} "$OUTDIR\resources\app\ui\ui.js"
  ${OrIfNot} ${FileExists} "$OUTDIR\resources\app\template\manifest.json"
  ${OrIfNot} ${FileExists} "$OUTDIR\rt\node\node.exe"
  ${OrIfNot} ${FileExists} "$OUTDIR\rt\git\cmd\git.exe"
  ${OrIfNot} ${FileExists} "$OUTDIR\rt\python\python.exe"
    Goto invalid
  ${EndIf}
  nsExec::ExecToStack '"$OUTDIR\rt\node\node.exe" "$OUTDIR\verify.cjs"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    Goto invalid
  ${EndIf}
  WriteINIStr "$OUTDIR\.pico.ini" "application" "id" "${MARK}"
  WriteINIStr "$OUTDIR\.pico.ini" "application" "version" "${VER}"
  WriteINIStr "$OUTDIR\.pico.ini" "application" "isolated" "$Portable"
  SetOutPath "$INSTDIR"
  ${If} $Previous == "yes"
    DetailPrint "正在保存进度并释放 Pico 组件…"
    StrCpy $2 "installed"
    ${If} $Portable == "yes"
      StrCpy $2 "isolated"
    ${EndIf}
    nsExec::ExecToStack '"$PLUGINSDIR\PicoRepair.exe" $2 "$INSTDIR"'
    Pop $0
    Pop $1
    ${If} $0 == 30
      !insertmacro Fail 30 "安装回滚未完成。新旧目录已保留，请联系维护人员。"
    ${EndIf}
    ${If} $0 != 0
      Goto busy
    ${EndIf}
    ; The shared worker leaves only verified copies of retained runtimes here.
    ${If} ${FileExists} "$INSTDIR\.pico-stage\*.*"
      RMDir /r "$INSTDIR\.pico-stage"
    ${EndIf}
  ${Else}
    ClearErrors
    Rename "$INSTDIR\.pico-stage" "$INSTDIR\app"
    IfErrors busy
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} $Portable != "yes"
    SetOutPath "$INSTDIR\app"
    CreateShortCut "$DESKTOP\Pico.lnk" "$INSTDIR\app\Pico.exe"
    CreateShortCut "$SMPROGRAMS\Pico.lnk" "$INSTDIR\app\Pico.exe"
    WriteRegStr HKCU "${REG}" "DisplayName" "Pico"
    WriteRegStr HKCU "${REG}" "DisplayVersion" "${VER}"
    WriteRegStr HKCU "${REG}" "Publisher" "Pico"
    WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\app\Pico.exe"
    WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${REG}" "NoModify" 1
    WriteRegDWORD HKCU "${REG}" "NoRepair" 1
    WriteRegDWORD HKCU "${REG}" "EstimatedSize" ${INSTALLKIB}
  ${EndIf}
  ${If} $Previous == "yes"
    ReadINIStr $0 "$INSTDIR\.pico-old\.pico.ini" "application" "id"
    ${If} $0 == "${MARK}"
      RMDir /r "$INSTDIR\.pico-old"
    ${EndIf}
  ${EndIf}
  SetErrorLevel 0
  Goto complete
invalid:
  SetOutPath "$INSTDIR"
  FileOpen $2 "$INSTDIR\pico-install.log" w
  FileWrite $2 "$0 $1"
  FileClose $2
  ${If} $Portable != "yes"
    RMDir /r "$INSTDIR\.pico-stage"
  ${EndIf}
  !insertmacro Fail 15 "组件校验失败。请核对安装包是否完整、磁盘空间和目录权限。$\r$\n$0 $1"
busy:
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\.pico-stage"
  ${If} $0 == 27
    !insertmacro Fail 27 "Windows 未允许修改安装目录，请检查目录权限和安全软件记录。"
  ${ElseIf} $0 == 28
    !insertmacro Fail 28 "已有安装正在进行，请保留首个安装窗口。"
  ${ElseIf} $0 == 29
    !insertmacro Fail 29 "还有任务或设备未能安全暂停。请在 Pico 任务中心查看进度。"
  ${ElseIf} $0 == 22
    !insertmacro Fail 22 "本机版本更新，请使用相同或更高版本的安装程序。"
  ${ElseIf} $0 == 24
    !insertmacro Fail 24 "Pico 组件已尝试关闭。$1"
  ${EndIf}
  !insertmacro Fail 16 "无法切换安装目录。当前工作区和设置已保留，请检查磁盘空间或重新获取安装包。"
complete:
  System::Call 'kernel32::CloseHandle(p $ImageMutex)'
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadINIStr $0 "$INSTDIR\app\.pico.ini" "application" "id"
  ${If} $0 != "${MARK}"
    !insertmacro Fail 21 "未识别出此目录中的 Pico，已停止卸载。"
  ${EndIf}
  ReadINIStr $Portable "$INSTDIR\app\.pico.ini" "application" "isolated"
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\.pico-old\*.*"
    !insertmacro Fail 22 "检测到保留的旧文件。请先检查 .pico-old 目录。"
  ${EndIf}
  ClearErrors
  Rename "$INSTDIR\app" "$INSTDIR\.pico-old"
  ${If} ${Errors}
    !insertmacro Fail 23 "当前程序正在使用，请先退出 Pico 并结束正在运行的测试。"
  ${EndIf}
  RMDir /r "$INSTDIR\.pico-old"
  ${If} $Portable != "yes"
    ReadRegStr $0 HKCU "${REG}" "InstallLocation"
    ${If} $0 == "$INSTDIR"
      Delete "$DESKTOP\Pico.lnk"
      Delete "$SMPROGRAMS\Pico.lnk"
      DeleteRegKey HKCU "${REG}"
    ${EndIf}
  ${EndIf}
  Delete "$INSTDIR\Uninstall.exe"
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
  SetErrorLevel 0
SectionEnd
