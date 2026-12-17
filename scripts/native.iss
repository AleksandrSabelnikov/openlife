[Setup]
AppId=NESHTAT.OpenLife.Preview
AppName=OpenLife Preview
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\OpenLife Preview
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
Compression=lzma2
SolidCompression=yes
DisableProgramGroupPage=yes

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\OpenLife Preview"; Filename: "{app}\OpenLife.exe"

[Run]
Filename: "{app}\OpenLife.exe"; Description: "OpenLife"; Flags: postinstall nowait skipifsilent

[Code]
function OpenProcess(Access: Cardinal; Inherit: Boolean; PID: Cardinal): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(Process: THandle; Timeout: Cardinal): Cardinal;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

function InitializeSetup(): Boolean;
var
  PID: Integer;
  Process: THandle;
begin
  Result := True;
  PID := StrToIntDef(ExpandConstant('{param:WAITPID|0}'), 0);
  if PID <= 0 then Exit;
  Process := OpenProcess($00100000, False, PID);
  if Process <> 0 then begin
    Result := WaitForSingleObject(Process, 60000) = 0;
    CloseHandle(Process);
  end;
end;
