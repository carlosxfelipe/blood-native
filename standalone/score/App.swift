import SwiftUI
import WatchConnectivity
#if os(iOS)
import ActivityKit
#endif

final class Board: NSObject, ObservableObject, WCSessionDelegate {
    @Published var score = UserDefaults.standard.data(forKey: "score")
        .flatMap { try? JSONDecoder().decode(Score.self, from: $0) } ?? Score()
    @Published var status = "Local scoring"
    @Published var selected: Int32 = 1
    #if os(iOS)
    @Published var activity = Activity<Match>.activities.first
    @Published var note = ""
    @Published var watchEpoch: Int64 = 0
    private var updates: Task<Void, Never>?

    func resetPair() {
        guard watchEpoch > 0, let fresh = score.newMatch(after: watchEpoch) else { return }
        score = fresh
        note = "New match saved. Wait for both scores to reset."
        save()
    }

    func start() {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            note = "Live Activities unavailable. You can still score here."
            return
        }
        do {
            guard let fresh = score.newMatch(after: watchEpoch) else { return }
            activity = try Activity.request(attributes: Match(number: selected),
                content: ActivityContent(state: .init(score: fresh.text, finished: false),
                                         staleDate: Date().addingTimeInterval(60)))
            score = fresh
            note = "Live score on Lock Screen"
            save()
        } catch { note = error.localizedDescription }
    }

    func update(finish: Bool = false) {
        guard let current = activity else { return }
        let content = ActivityContent<Match.ContentState>(
            state: .init(score: score.text, finished: finish),
            staleDate: finish ? nil : Date().addingTimeInterval(60))
        let previous = updates
        updates = Task {
            await previous?.value
            if finish {
                await current.end(content, dismissalPolicy: .after(Date().addingTimeInterval(30)))
            } else {
                await current.update(content)
            }
        }
        if finish {
            activity = nil
            note = "Final score \(score.text)"
        }
    }
    #endif

    override init() {
        super.init()
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    func save() {
        guard let encoded = try? JSONEncoder().encode(score) else { return }
        UserDefaults.standard.set(encoded, forKey: "score")
        guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
        do {
            try WCSession.default.updateApplicationContext(["score": encoded])
            status = WCSession.default.isReachable ? "Paired" : "Offline · saved"
        } catch { status = "Saved locally" }
    }

    func tap(_ team: Int32) {
        score.tap(team)
        save()
        #if os(iOS)
        update()
        #endif
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        guard state == .activated else { return }
        self.session(session, didReceiveApplicationContext: session.receivedApplicationContext)
        DispatchQueue.main.async { self.save() }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async { self.save() }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        guard let data = context["score"] as? Data,
              let peer = try? JSONDecoder().decode(Score.self, from: data) else { return }
        DispatchQueue.main.async {
            let before = self.score
            #if os(watchOS)
            self.score.receive(peer, fromPhone: true)
            #else
            self.watchEpoch = max(self.watchEpoch, peer.epoch)
            self.score.receive(peer, fromPhone: false)
            #endif
            guard before != self.score else { return }
            self.save()
            #if os(iOS)
            self.update()
            #endif
        }
    }

    #if os(iOS)
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }
    #endif
}

@main struct ScoreApp: App {
    @StateObject var board = Board()
    @State private var confirmReset = false

    var body: some Scene {
        WindowGroup {
            VStack {
                #if os(iOS)
                Text("Match \(board.selected)").font(.title)
                #endif
                Text(board.score.text).font(.largeTitle.monospacedDigit())
                HStack {
                    Button("Home") { board.tap(1) }
                    Button("Away") { board.tap(2) }
                }.buttonStyle(.borderedProminent)
                Button("Undo") { board.tap(0) }.disabled(board.score.history == 1)
                Text(board.status).font(.caption)
                #if os(iOS)
                if let live = board.activity {
                    Button("Finish match \(live.attributes.number)") { board.update(finish: true) }
                } else {
                    Button("Start new live match") { board.start() }
                    if board.watchEpoch > 0 {
                        Button("Reset pair") { confirmReset = true }
                            .confirmationDialog("Clear points on both devices?", isPresented: $confirmReset,
                                                titleVisibility: .visible) {
                                Button("Reset both scores", role: .destructive) { board.resetPair() }
                            }
                    }
                }
                Text(board.note).font(.caption)
                #endif
            }
            .onOpenURL { url in
                guard url.scheme == "bloodscore", url.host == "match",
                      let id = Int32(url.lastPathComponent) else { return }
                let next = score_select(board.selected, id)
                guard next != board.selected else { return }
                board.selected = next
            }
            .onAppear {
                if CommandLine.arguments.contains("--score-test") { smoke() }
            }
        }
    }
}

func smoke() {
    var phone = Score()
    var watch = Score()
    for action: Int32 in [1, 1, 2, 2, 0] {
        phone.tap(action)
        watch.tap(action)
        precondition(phone == watch)
    }
    precondition(phone.text == "2 – 1")
    let offline = watch
    watch.tap(2)
    phone.receive(watch, fromPhone: false)
    phone.receive(watch, fromPhone: false)
    phone.receive(offline, fromPhone: false)
    watch.receive(phone, fromPhone: true)
    precondition(phone.text == "4 – 3" && watch.text == phone.text)
    phone = Score(epoch: 2)
    watch.receive(phone, fromPhone: true)
    phone.receive(offline, fromPhone: false)
    precondition(watch == phone && phone.text == "0 – 0")
    watch.tap(1)
    let late = watch
    phone = Score()
    phone.receive(watch, fromPhone: false)
    precondition(phone == Score())
    phone = phone.newMatch(after: watch.epoch)!
    watch.receive(phone, fromPhone: true)
    precondition(watch == phone && watch.epoch == 3)
    watch.tap(2)
    phone.receive(watch, fromPhone: false)
    phone.receive(late, fromPhone: false)
    precondition(phone.text == "0 – 1" && phone.text == watch.text)
    let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    try! "passed".write(to: url.appendingPathComponent("score-test"), atomically: true, encoding: .utf8)
}
