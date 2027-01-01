import SwiftUI

struct Score: Codable, Equatable {
    var epoch: Int64 = 1
    var history: UInt64 = 1
    var revision: Int64 = 0
    var remote: UInt64 = 1
    var seen: Int64 = 0

    var text: String {
        let home = score_count(history, 1) + score_count(remote, 1)
        let away = score_count(history, 2) + score_count(remote, 2)
        return "\(home) – \(away)"
    }

    mutating func tap(_ team: Int32) {
        let updated = score_tap(history, team)
        guard updated != history else { return }
        history = updated
        revision += 1
    }

    func newMatch(after watchEpoch: Int64) -> Score? {
        let next = score_reset_epoch(epoch, watchEpoch)
        return next > 0 ? Score(epoch: next) : nil
    }

    mutating func receive(_ peer: Score, fromPhone: Bool) {
        let action = score_newer(epoch, seen, peer.epoch, peer.revision)
        guard action != 0 else { return }
        if action == 2 {
            guard fromPhone else { return }
            self = Score(epoch: peer.epoch)
        }
        remote = peer.history
        seen = peer.revision
    }
}

#if os(iOS)
import ActivityKit

struct Match: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let score: String
        let finished: Bool
    }
    var number: Int32
}
#endif
