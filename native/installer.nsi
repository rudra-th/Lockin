; Lockin for Windows - per-user NSIS installer.
; Built by tools/native-build.mjs, which passes VERSION, FILEVERSION, EXE,
; OUTFILE, ICON and ESTIMATEDSIZE with /D switches.

Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
SetCompressor /SOLID lzma
RequestExecutionLevel user

!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef VERSION
  !define VERSION "4.1.0"
!endif
!ifndef FILEVERSION
  !define FILEVERSION "4.1.0.0"
!endif
!ifndef EXE
  !define EXE "..\target\release\lockin-desktop.exe"
!endif
!ifndef OUTFILE
  !define OUTFILE "Lockin-Setup-${VERSION}.exe"
!endif
!ifndef ICON
  !define ICON "..\desktop\src-tauri\icons\icon.ico"
!endif
!ifndef ESTIMATEDSIZE
  !define ESTIMATEDSIZE "12000"
!endif

!define APP_NAME "Lockin"
!define APP_EXE "lockin-desktop.exe"
!define APP_KEY "Software\Lockin\Lockin"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lockin"
!define REPO_URL "https://github.com/rudra-th/Lockin"

Name "${APP_NAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Lockin"
InstallDirRegKey HKCU "${APP_KEY}" "InstallDir"
BrandingText "${APP_NAME} ${VERSION}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Lockin"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcut

VIProductVersion "${FILEVERSION}"
VIFileVersion "${FILEVERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "Lockin Setup"
VIAddVersionKey /LANG=1033 "CompanyName" "Lockin"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" ""

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Function .onInit
  SetShellVarContext current
FunctionEnd

Function un.onInit
  SetShellVarContext current
FunctionEnd

Function KillApp
  FindWindow $0 "" "${APP_NAME}"
  StrCmp $0 0 done
  IfSilent doKill
  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION|MB_DEFBUTTON1 "Lockin is running. Click OK to close it and continue, or Cancel to stop." /SD IDOK IDOK doKill
  Abort
doKill:
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM ${APP_EXE} /T /F'
  Pop $0
  Pop $1
  Sleep 400
done:
FunctionEnd

Function CreateDesktopShortcut
  SetShellVarContext current
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
FunctionEnd

Section "Install"
  Call KillApp
  SetOutPath "$INSTDIR"
  File /oname=${APP_EXE} "${EXE}"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  ${If} ${Silent}
    Call CreateDesktopShortcut
  ${EndIf}

  WriteRegStr HKCU "${APP_KEY}" "" "$INSTDIR"
  WriteRegStr HKCU "${APP_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Lockin" "" "$INSTDIR"

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegStr HKCU "${UNINST_KEY}" "MainBinaryName" "${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "${REPO_URL}"
  WriteRegStr HKCU "${UNINST_KEY}" "HelpLink" "${REPO_URL}"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" ${ESTIMATEDSIZE}
SectionEnd

Function un.KillApp
  FindWindow $0 "" "${APP_NAME}"
  StrCmp $0 0 done
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM ${APP_EXE} /T /F'
  Pop $0
  Pop $1
  Sleep 400
done:
FunctionEnd

Section "Uninstall"
  Call un.KillApp
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$DESKTOP\${APP_NAME}.lnk"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"
  DeleteRegKey /ifempty HKCU "Software\Lockin"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_NAME}"
SectionEnd
