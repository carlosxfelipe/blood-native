import SwiftUI
import WidgetKit
import ActivityKit

struct Kickoff: TimelineEntry {
    let date: Date
    let number: Int32
}

struct Schedule: TimelineProvider {
    func placeholder(in context: Context) -> Kickoff { Kickoff(date: Date(), number: 1) }
    func getSnapshot(in context: Context, completion: @escaping (Kickoff) -> Void) {
        completion(placeholder(in: context))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Kickoff>) -> Void) {
        let now = Int64(Date().timeIntervalSince1970)
        let defaults = UserDefaults.standard
        if defaults.object(forKey: "anchor") == nil { defaults.set(now, forKey: "anchor") }
        let start = Int64(defaults.integer(forKey: "anchor"))
        let first = start + 900
        let second = start + 1800
        let entries = ([now] + [first, second].filter { $0 > now }).map {
            Kickoff(date: Date(timeIntervalSince1970: Double($0)), number: score_next($0, first, second))
        }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct NextMatch: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextMatch", provider: Schedule()) { entry in
            VStack(alignment: .leading) {
                Text("Up next").font(.caption)
                Text(entry.number == 0 ? "No matches" : "Match \(entry.number)").font(.headline)
            }
            .containerBackground(.fill.tertiary, for: .widget)
            .widgetURL(entry.number == 0 ? nil : URL(string: "bloodscore://match/\(entry.number)"))
        }
        .configurationDisplayName("Next match")
        .supportedFamilies([.systemSmall])
    }
}

struct LiveScore: Widget {
    func label(_ context: ActivityViewContext<Match>) -> String {
        context.state.finished ? "Final" : context.isStale ? "Stale" : "Live"
    }
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: Match.self) { context in
            HStack {
                Text("Match \(context.attributes.number) · \(label(context))")
                Spacer()
                Text(context.state.score).font(.title)
            }.padding()
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) {
                    Text("\(label(context)) · \(context.state.score)")
                }
            } compactLeading: {
                Text(label(context))
            } compactTrailing: {
                Text(context.state.score)
            } minimal: {
                Text(label(context).prefix(1))
            }
        }
    }
}

@main struct MatchWidgets: WidgetBundle {
    var body: some Widget {
        NextMatch()
        LiveScore()
    }
}
