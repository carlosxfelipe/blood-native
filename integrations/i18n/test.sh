set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -c advice.detachedHead=false clone --quiet --depth 1 --branch v1.3.1 https://github.com/FernandoX7/blood-i18n.git "$work/upstream"
test "$(git -C "$work/upstream" rev-parse HEAD)" = 1bc364bb8ac85bc705f9261c4dd553ac90b092f9
mkdir -p "$work/pkg" "$work/.blood-native"
cp -R "$work/upstream/pkg/i18n" "$work/pkg/"
cp -R integrations/i18n/src "$work/"
cp examples/counter/package.json "$work/"
node --input-type=module -e 'import { openProject, syncProject } from "./packages/blood-native/tools/project.mjs"; syncProject(openProject(process.argv[1]))' "$work"
cd "$work"
find pkg/i18n -name '*.blood' -exec perl -pi -e 's/\.round_dp_with\(/.round_dp(/g; s/decimal\.Decimal\.parse_bytes\(/decimal.Decimal.parse(/g' {} +
echo 'Workspace { members: ["src", "pkg/i18n", ".blood-native/native", ".blood-native/host"], toolchain: "0.0.30" }' > workspace.blood
blood pkg lock
blood pkg fetch
blood check src
blood test src
blood build bn_host --emit cdylib --target wasm32-unknown-unknown -o demo.wasm
