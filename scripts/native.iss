[Setup]
AppId=NESHTAT.OpenLife.Preview
AppName=OpenLife Preview
AppVersion=0.5.0-preview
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
