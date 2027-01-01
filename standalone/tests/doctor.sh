#!/bin/bash
set -euo pipefail
plasma="$(cd "$(dirname "$0")/.." && pwd)/plasma"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/user home" PATH="$tmp/bin:$PATH"
unset JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT ANDROID_NDK_HOME BUILD_TOOLS
mkdir "$tmp/bin"
printf '%s\n' '#!/bin/bash' 'echo "blood 0.0.30 (fixture)"' > "$tmp/bin/blood"
chmod +x "$tmp/bin/blood"
"$plasma" --help | grep -F 'doctor ios|android'
sdk="$HOME/Android/Sdk"
jdk="$tmp/java home"
ndk="$sdk/ndk/28.2"
mkdir -p "$jdk/bin" "$sdk/platforms/android-36" "$sdk/build-tools/36.0.0" "$sdk/platform-tools" "$ndk/toolchains/llvm/prebuilt/test/bin" "$sdk/ndk/29"
touch "$sdk/platforms/android-36/android.jar"
for file in "$jdk/bin/"{javac,keytool,java} "$sdk/platform-tools/adb" "$sdk/build-tools/36.0.0/"{aapt2,d8,apksigner,zipalign} "$ndk/toolchains/llvm/prebuilt/test/bin/clang"; do
  touch "$file"
  chmod +x "$file"
done
cp -R "$ndk" "$sdk/ndk/9.3"
ln -s "$jdk/bin/javac" "$tmp/bin/javac"
"$plasma" doctor android > "$tmp/report"
grep -F "$ndk/toolchains" "$tmp/report"
grep -F "$jdk/bin/javac" "$tmp/report"
if ANDROID_HOME="$tmp/missing" "$plasma" doctor android > /dev/null 2>&1; then exit 1; fi
if JAVA_HOME="$tmp/missing" "$plasma" doctor android > /dev/null 2>&1; then exit 1; fi
if ANDROID_NDK_HOME="$tmp/missing" "$plasma" doctor android > /dev/null 2>&1; then exit 1; fi
ANDROID_NDK_HOME="$sdk/ndk/9.3" "$plasma" doctor android > "$tmp/report"
grep -F "$sdk/ndk/9.3/toolchains" "$tmp/report"
mv "$sdk" "$tmp/custom sdk"
ANDROID_SDK_ROOT="$tmp/custom sdk" "$plasma" doctor android > "$tmp/report"
grep -F "$tmp/custom sdk/platform-tools/adb" "$tmp/report"
echo 'Passed Android tool discovery and path overrides'
