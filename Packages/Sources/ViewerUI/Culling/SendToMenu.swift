import RawBoyBrowseKit
import SwiftUI

/// "Send to ▸": the apps from Settings, for the photos in [ids], or for a folder when [folder] is set.
struct SendToMenu: View {
    let app: AppModel
    var ids: [String]?
    var folder: URL?

    var body: some View {
        let apps = SendToApps.apps
        Menu("Send to") {
            ForEach(apps, id: \.self) { target in
                Button(SendToApps.name(of: target)) {
                    if let folder {
                        app.send([folder], to: target)
                    } else {
                        app.perform(.sendTo(target.path), ids)
                    }
                }
            }
            // Photos have RawBoy Auto at the top of their menus (`EditorAndAutoMenu`, the Edit menu's entry): only a
            // folder has no other way to it.
            if let folder, ViewerHost.handOff.canSendToAuto {
                Menu("RawBoy Auto") {
                    ForEach(AutoImport.allCases, id: \.self) { how in
                        Button(how.label) { app.sendToAuto([folder], as: how) }
                    }
                }
            }
            if let folder, ViewerHost.handOff.canSendToPacker {
                Button("RawBoy Packer") { app.sendToPacker([folder], folders: true) }
            }
            if apps.isEmpty { Text("No apps yet: add them in Settings") }
        }
    }
}

/// The two top-level entries of a photo's right-click menu: send to the editor (RawBoy Pro in Desktop) and to RawBoy
/// Auto as Looks, Film or As is. Any file type the host takes: raws, JPEG, HEIC, PNG, TIFF.
struct EditorAndAutoMenu: View {
    let app: AppModel
    let ids: [String]

    var body: some View {
        let hasVideo = ids.contains { PhotoFileType(fileName: $0) == .video }
        let hasPhoto = ids.contains { PhotoFileType(fileName: $0) != .video }
        if hasVideo, ViewerHost.handOff.canSendToVideo {
            Button("Send to RawBoy Video") { app.perform(.sendToVideo, ids) }
        }
        if hasPhoto {
            Button("Send to \(app.viewer.model.editor.name)") { app.openInEditor(ids) }
        }
        if ids.contains(where: { PhotoFileType(fileName: $0) == .raw }), ViewerHost.handOff.canSendToPacker {
            Button("Send to RawBoy Packer") { app.perform(.sendToPacker, ids) }
        }
        if hasPhoto, ViewerHost.handOff.canSendToAuto {
            Menu("Send to RawBoy Auto") {
                ForEach(AutoImport.allCases, id: \.self) { how in
                    Button(how.label) { app.perform(.sendToAuto(how), ids) }
                }
            }
        }
    }
}
