' fishmem Studio 静默后台启动脚本（彻底无黑框、不占任务栏窗口、防重复启动）
Option Explicit

Dim fso, shell, scriptDir, ensureScript, nodeExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
ensureScript = fso.BuildPath(scriptDir, "ensure-studio.mjs")

nodeExe = shell.ExpandEnvironmentStrings("%FISHMEM_NODE_PATH%")
If nodeExe = "" Or nodeExe = "%FISHMEM_NODE_PATH%" Or Not fso.FileExists(nodeExe) Then
  nodeExe = "node.exe"
End If

cmd = """" & nodeExe & """ """ & ensureScript & """ --quiet"
' 参数 0 = 隐藏窗口 (SW_HIDE)，False = 不阻塞调用方
shell.Run cmd, 0, False
