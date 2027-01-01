# The Crossing

Run `npm start` from this folder. The reader opens on one paragraph per page. Previous and Next move the reading position by one paragraph, even in a two-page spread.

An optional Expo module named `ReaderPosture` can emit `change` when the listener starts and whenever the window or posture changes. Use window points, including safe areas. A vertical hinge between x 350 and 380 in an 800-point window sends `{"axis":"vertical","start":350,"end":380,"span":800}`. For a horizontal hinge use y coordinates and the window height. Send an empty object when flat.

The first page owns the controls. The second previews the following paragraph. Missing or stale bounds and panes smaller than 224 points along the split axis fall back to one page. Run `npm test` here to try simulated book and tabletop bounds. The sample supplies the listener and tests. The hardware module comes from the host app.
