# Match score

An optional native example for Apple silicon Macs. The iPhone app, watch app and widget link Blood directly. They don't change the starter or run inside Expo Go.

Install Blood 0.0.30, Xcode with iOS 17.4 or newer and watchOS 10.4 or newer simulator SDKs, and Python 3. Pair and boot two simulators in Xcode, then run from this directory.

```sh
xcrun simctl list pairs
./build.sh
./test.sh IPHONE_UDID WATCH_UDID
```

The test runs the same sequence inside each app. It simulates lost connectivity by holding back one replica, then delivering snapshots twice and out of order. With Maestro installed, run `maestro --device IPHONE_UDID test route.yaml` to open the second match link twice. The test uses temporary scores and leaves saved points alone.

## Try the pair

Score a point on each device. Undo removes the last point entered on that device. Each side stores up to 62 points per match. Disconnect the phone and add two points on the watch. Reconnect and check both screens agree after WatchConnectivity delivers the latest state. Relaunch the apps and check the points are still counted once. The phone starts a new match and a watch still scoring the old match discards those old points when it receives the new start.

## Next match

Add the small Next match widget on the iPhone, then close the app. Its local demo schedule starts when WidgetKit requests the first timeline. Match 1 and Match 2 kick off 15 and 30 minutes later. Check the second entry opens Match 2. Repeated taps select the same match without pushing another screen. After both kickoffs it shows No matches. WidgetKit controls refresh timing. Reinstall the phone app to reset the widget schedule. Reinstalling can also clear its score.

If the watch still has the previous score, open both paired apps and wait for the phone to receive the watch snapshot. Finish any live match. Choose **Reset pair** on the phone, then **Reset both scores**. This discards points on both devices. Wait until both show zero before scoring. The new match number used for syncing is higher than either saved number, so delayed points from before the reset are ignored. The link selects the next match to start and leaves any current Live Activity intact.

## Live score

On iPhone, choose Start new live match, add points, then look at the Lock Screen. Wait a minute without updates for Stale. A point or undo refreshes the score. Finish sends the final score and requests dismissal after 30 seconds. Turn off Live Activities in Settings to try local scoring without the activity.

The scripts create ad hoc simulator bundles only. For real devices use signed Xcode iOS App, Widget Extension and companion watchOS App targets with matching identifiers, the phone's Live Activities setting and URL scheme from package.py. Link device builds of the Blood library instead of the simulator archives. Include Shared.swift and Bridge.h in each target, App.swift in the apps and Widgets.swift only in the extension. Verify Lock Screen dismissal and real radio disconnection on a paired iPhone and watch. The simulator model test cannot establish either.
