import AppKit
import Observation
import RawBoyBrowseKit
import SwiftUI
import ViewerImaging

/// One photo to export and the folder its export goes to.
struct ExportItem: Sendable {
    let url: URL
    let orientation: Int?
    let crop: CropRect?
    let destination: URL
}

/// One export running in the background: the browser's bar shows how far it has got, and the user can keep working.
@MainActor
@Observable
final class ExportJob {
    enum State: Equatable { case running, finished, cancelled }

    let total: Int
    /// The first folder written to: what Show in Finder opens when it is the only one.
    let destination: URL
    /// What the summary names: the destination folder, or \"each folder\" for a batch over several.
    let label: String
    /// Every folder written to.
    let places: [URL]
    private(set) var done = 0
    private(set) var failed: [String] = []
    private(set) var state = State.running
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored var onChange: (() -> Void)?

    init(total: Int, destination: URL, places: [URL] = [], label: String? = nil) {
        self.total = total
        self.destination = destination
        self.label = label ?? destination.lastPathComponent
        self.places = places.isEmpty ? [destination] : places
    }

    var processed: Int { done + failed.count }
    var fraction: Double { total == 0 ? 1 : Double(processed) / Double(total) }
    var isRunning: Bool { state == .running }

    /// One line for the bar when the job is over.
    var summary: String {
        let name = label
        let photos = "\(done) photo\(done == 1 ? "" : "s")"
        switch state {
        case .running: return "Exporting \(processed) of \(total)…"
        case .cancelled: return "Export stopped: \(photos) saved to \(name)"
        case .finished:
            if failed.isEmpty { return "Exported \(photos) to \(name)" }
            let shown = failed.prefix(3).joined(separator: ", ") + (failed.count > 3 ? "…" : "")
            return "Exported \(done); couldn't export \(shown)"
        }
    }

    func start(items: [ExportItem], options: ExportOptions) {
        let suffix = ExportOptions.sanitizedSuffix(options.nameSuffix)
        task = Task { [weak self] in
            for item in items {
                if Task.isCancelled { break }
                let ok = await Task.detached(priority: .userInitiated) {
                    guard
                        (try? FileManager.default.createDirectory(
                            at: item.destination, withIntermediateDirectories: true)) != nil
                    else { return false }
                    let out = try? Exporter.export(
                        item.url, orientation: item.orientation, crop: item.crop, to: item.destination,
                        options: options, suffix: suffix)
                    return out != nil
                }.value
                guard let self else { return }
                if ok { done += 1 } else { failed.append(item.url.lastPathComponent) }
            }
            self?.finish()
        }
    }

    func cancel() {
        guard isRunning else { return }
        task?.cancel()
    }

    private func finish() {
        state = (task?.isCancelled ?? false) ? .cancelled : .finished
        onChange?()
    }

    func reveal() {
        switch Self.revealPlan(places) {
        case .select(let urls): NSWorkspace.shared.activateFileViewerSelecting(urls)
        case .open(let url): NSWorkspace.shared.open(url)
        }
    }

    enum Reveal: Equatable {
        case select([URL])
        case open(URL)
    }

    /// Finder opens a window for each parent of the folders it selects, so a few folders are selected and more than
    /// [maxSelected] open their nearest common folder instead.
    nonisolated static func revealPlan(_ places: [URL], maxSelected: Int = 8) -> Reveal {
        guard let first = places.first else { return .open(FileManager.default.homeDirectoryForCurrentUser) }
        if places.count == 1 { return .open(first) }
        if places.count <= maxSelected { return .select(places) }
        return .open(commonFolder(places))
    }

    /// The deepest folder that contains all of [urls] (or is one of them).
    nonisolated static func commonFolder(_ urls: [URL]) -> URL {
        let paths = urls.map { $0.standardizedFileURL.pathComponents }
        guard var common = paths.first else { return URL(fileURLWithPath: "/") }
        for path in paths.dropFirst() {
            var n = 0
            while n < common.count, n < path.count, common[n] == path[n] { n += 1 }
            common = Array(common.prefix(n))
        }
        return URL(fileURLWithPath: NSString.path(withComponents: common.isEmpty ? ["/"] : common))
    }
}

/// The browser bar's export progress: a thin bar with the count and Stop while it runs, then the result with
/// Show in Finder and a dismiss button.
struct ExportProgress: View {
    let job: ExportJob
    let onDismiss: () -> Void

    var body: some View {
        HStack(spacing: DesignTokens.Spacing.sm) {
            if job.isRunning {
                ProgressView(value: job.fraction)
                    .progressViewStyle(.linear)
                    .tint(Theme.amber)
                    .frame(width: 120)
                Text("Exporting \(job.processed) of \(job.total)")
                    .font(Theme.label.monospacedDigit())
                    .foregroundStyle(Theme.ashMuted)
                Button("Stop") { job.cancel() }
                    .buttonStyle(.rawBoy)
                    .help("Stops after the photo being exported; the ones done stay")
            } else {
                Text(job.summary)
                    .font(Theme.label)
                    .foregroundStyle(job.failed.isEmpty ? Theme.ashMuted : Theme.amber)
                    .lineLimit(1)
                Button("Show in Finder") { job.reveal() }
                    .buttonStyle(.rawBoy)
                Button(action: onDismiss) { Image(systemName: "xmark") }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ashMuted)
                    .help("Dismiss")
            }
        }
    }
}
