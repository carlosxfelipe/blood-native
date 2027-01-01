set -eu
unset DISPLAY WAYLAND_SOCKET
export XDG_RUNTIME_DIR="$(mktemp -d)"
export WAYLAND_DISPLAY=plasma-test GSK_RENDERER=cairo GTK_A11Y=none
weston --backend=headless-backend.so --socket="$WAYLAND_DISPLAY" --idle-time=0 --no-config >"$XDG_RUNTIME_DIR/weston.log" 2>&1 &
pid=$!
cleanup() {
    kill "$pid" 2>/dev/null || true
    wait "$pid" || true
    rm -rf "$XDG_RUNTIME_DIR"
}
trap cleanup EXIT
for i in $(seq 1 100); do
    if [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]; then break; fi
    sleep .1
done
if [ ! -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]; then
    cat "$XDG_RUNTIME_DIR/weston.log"
    exit 1
fi
exercise() {
    if ! WAYLAND_DEBUG=client timeout 120 "$@" --smoke 2>"$XDG_RUNTIME_DIR/protocol.log"; then
        tail -80 "$XDG_RUNTIME_DIR/protocol.log"
        exit 1
    fi
    grep -F 'set_app_id("org.example.Counter")' "$XDG_RUNTIME_DIR/protocol.log"
}
build=standalone/desktop/build.py
exercise /usr/bin/python3 "$build" examples/counter --app-id org.example.Counter
/usr/bin/python3 "$build" examples/counter --backend wayland --app-id org.example.Counter --bundle "$XDG_RUNTIME_DIR/Counter"
exercise "$XDG_RUNTIME_DIR/Counter/Counter"
/usr/bin/python3 "$build" standalone/desktop/form --backend wayland --smoke
