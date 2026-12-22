# Recompile l'APK Android : .\construire-apk.ps1  ->  Instants.apk
# Pensez à augmenter versionCode dans android/app/build.gradle avant de distribuer une mise à jour.
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = "$env:USERPROFILE\outils\jdk-21.0.13.1+2"
$env:ANDROID_HOME = "$env:USERPROFILE\Android\Sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
Set-Location $PSScriptRoot
npm run android
Set-Location android
.\gradlew.bat assembleRelease --no-daemon -q
Copy-Item app\build\outputs\apk\release\app-release.apk ..\Instants.apk -Force
Set-Location ..
Write-Host "APK prêt : $PSScriptRoot\Instants.apk"
