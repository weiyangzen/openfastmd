import FastMDMobileCore
import Foundation
import UIKit

@MainActor
@available(iOS 15.0, *)
extension MobileReaderStore {
    func goBack() {
        navigateHistory(forward: false)
    }

    func goForward() {
        navigateHistory(forward: true)
    }

    func handleFolderPicked(_ folderURL: URL) {
        isFolderPickerPresented = false
        guard let pending = pendingFolderGrantPrompt else { return }
        pendingFolderGrantPrompt = nil

        let verification = sceneSession.folderResolver.verifySource(
            pending.sourceIdentity,
            inFolder: folderURL,
            isSecurityScoped: true
        )
        switch verification {
        case .rejected(let reason):
            statusBanner = reason
        case .verified(let grant):
            sceneSession.setFolderGrant(grant, breadcrumbs: grant.sourceBreadcrumbs)
            resolveAndOpenNestedMarkdown(grant: grant, parts: pending.parts, fragment: pending.fragment)
        }
    }

    func cancelFolderPicker() {
        isFolderPickerPresented = false
        pendingFolderGrantPrompt = nil
    }

    func startSaveCopy() {
        guard let job = prepareNeutralSaveCopyJob() else { return }
        pendingSaveCopyExport = job
    }

    func startSavePdfCopy() {
        guard let job = preparePdfSaveCopyJob() else { return }
        pendingSaveCopyExport = job
    }

    func startShareCopy() {
        guard let job = prepareNeutralSaveCopyJob() else { return }
        pendingShareCopyJob = job
    }

    func finishSaveCopy(savedURL: URL?) {
        if let job = pendingSaveCopyExport {
            job.tempFile.cleanup()
            if let savedURL {
                let kind = job.suggestedName.lowercased().hasSuffix(".pdf") ? "Exported PDF" : "Exported HTML"
                let location = IOSSaveCopyFilenamePolicy.formatSavedLocation(
                    destinationURL: savedURL,
                    fallbackName: job.suggestedName
                )
                statusBanner = "\(kind) → \(location)"
            }
        }
        pendingSaveCopyExport = nil
    }

    func finishShareCopy(completed: Bool) {
        if let job = pendingShareCopyJob {
            job.tempFile.cleanup()
            if completed {
                statusBanner = "Shared copy: \(job.suggestedName)"
            }
        }
        pendingShareCopyJob = nil
    }

    func handleLinkTap(_ rawURLString: String) {
        switch IOSReaderLinkClassifier.classify(rawURLString) {
        case .anchor(let fragment):
            seekToFragment(fragment)

        case .nestedMarkdown(let rawHref, let parts, let fragment):
            handleNestedMarkdownTap(rawHref: rawHref, parts: parts, fragment: fragment)

        case .external(let href):
            if let url = URL(string: href) {
                pendingExternalLinkURL = url
            }

        case .blocked:
            let decision = linkPolicy.decision(for: rawURLString, isRemoteResource: false)
            switch decision.kind {
            case .confirm, .allowed:
                if !IOSReaderLinkClassifier.hasCredentialsInURL(rawURLString),
                   let normalized = decision.normalizedURLString,
                   let url = URL(string: normalized) {
                    pendingExternalLinkURL = url
                } else {
                    statusBanner = "Blocked unsafe link target."
                }
            case .blocked:
                statusBanner = "Blocked unsafe link target."
            }
        }
    }

    func openLocalFileURL(_ url: URL, entryPoint: IOSDocumentEntryPoint) {
        let displayName = IOSDisplayNamePolicy().displayName(for: url.lastPathComponent)
        do {
            let request = IOSDocumentEntryRequest(
                entryPoint: entryPoint,
                url: url,
                isUserSelected: entryPoint == .documentPicker
            )
            switch try entryCoordinator.action(for: request) {
            case .openDocumentURL(let validatedURL, let origin, let persistBookmark):
                loadRootDocument(at: validatedURL, origin: origin, persistBookmark: persistBookmark)
            case .loadSharedText(let text, let name):
                openSharedText(text, displayName: name)
            case .showLauncher:
                closeCurrentDocument()
            }
        } catch let error as IOSDocumentEntryError {
            let message = error == .unsupportedDocumentType
                ? "Only Markdown files (.md, .markdown, .mdown, .mkd) can be opened."
                : "Could not open \(displayName)."
            presentError(.openFailed, displayName: displayName, message: message)
        } catch {
            presentError(.openFailed, displayName: displayName, message: "Could not open \(displayName).")
        }
    }

    func openSharedText(_ text: String, displayName: String) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        statusBanner = nil
        do {
            let loadResult = try entryCoordinator.makeTemporarySharedTextLoadResult(text: text, displayName: displayName)
            screenState = engine.renderingState(
                displayName: loadResult.metadata.displayName,
                selectedFontTier: screenState.selectedFontTier,
                themeScheme: screenState.themeScheme
            )
            activeLoadTask = Task {
                await commitRenderedResult(
                    loadResult,
                    sourceURL: nil,
                    isNested: false,
                    fragment: "",
                    folderGrant: nil,
                    breadcrumbs: [displayName]
                )
            }
        } catch {
            presentError(.openFailed, displayName: displayName, message: "Shared Markdown text was empty.")
        }
    }

    func loadRootDocument(
        at url: URL,
        origin: MobileSourceOrigin,
        persistBookmark: Bool,
        folderGrant: IOSFolderGrant? = nil,
        breadcrumbs: [String] = []
    ) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        statusBanner = nil
        isSearchVisible = false
        searchQuery = ""

        let displayName = IOSDisplayNamePolicy().displayName(for: url.lastPathComponent)
        let fontTier = screenState.selectedFontTier
        let theme = screenState.themeScheme
        screenState = engine.loadingState(displayName: displayName, selectedFontTier: fontTier, themeScheme: theme)

        activeLoadTask = Task {
            let bookmarkData: Data? = persistBookmark
                ? IOSSecurityScopedAccess.withAccess(to: url) { _ in
                    try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
                }
                : nil
            do {
                let loadWork = try await fileIO.loadDocumentOffMainActor(
                    at: url,
                    origin: origin,
                    access: .readOnly,
                    bookmarkData: bookmarkData
                )
                guard !Task.isCancelled else { return }
                if persistBookmark, let bookmarkData {
                    try? recentStore.upsertUserSelectedDocument(
                        url: url,
                        bookmarkData: bookmarkData,
                        contentTypeIdentifier: loadWork.value.metadata.contentTypeIdentifier,
                        openedAt: loadWork.value.loadedAt,
                        byteCount: loadWork.value.metadata.byteCount
                    )
                    Self.saveRecentRecords(recentStore.records)
                }
                self.screenState = self.engine.renderingState(
                    displayName: loadWork.value.metadata.displayName,
                    selectedFontTier: fontTier,
                    themeScheme: theme
                )
                await commitRenderedResult(
                    loadWork.value,
                    sourceURL: url,
                    isNested: false,
                    fragment: "",
                    folderGrant: folderGrant,
                    breadcrumbs: breadcrumbs.isEmpty ? [url.lastPathComponent] : breadcrumbs
                )
            } catch let entryError as IOSDocumentEntryError {
                guard !Task.isCancelled else { return }
                let code: FastMDErrorCode = entryError == .unsupportedEncoding ? .unsupportedEncoding : .readFailed
                let message = entryError == .unsupportedEncoding
                    ? "\(displayName) uses an unsupported text encoding (UTF-8 required)."
                    : "Failed to read \(displayName)."
                presentError(code, displayName: displayName, message: message)
            } catch {
                guard !Task.isCancelled else { return }
                presentError(.readFailed, displayName: displayName, message: "Failed to read \(displayName).")
            }
        }
    }

    private func seekToFragment(_ fragment: String) {
        guard let idx = IOSReaderLinkClassifier.resolveAnchorBlockIndex(in: screenState.renderedBlocks, fragment: fragment) else {
            statusBanner = "Section '#\(fragment)' was not found."
            return
        }
        let block = screenState.renderedBlocks[idx]
        let anchor = IOSScrollAnchor(blockIndex: idx, offsetPx: 0, blockId: block.id.rawValue)
        sceneSession.updateScrollAnchor(anchor)
        scrollAnchorToRestore = anchor
        scrollRestoreGeneration &+= 1
    }

    private func handleNestedMarkdownTap(rawHref: String, parts: [String], fragment: String) {
        if let grant = sceneSession.activeFolderGrant {
            resolveAndOpenNestedMarkdown(grant: grant, parts: parts, fragment: fragment)
            return
        }
        guard let doc = activeDocument, let url = activeDocumentURL, let sha = activeContentSHA256 else {
            statusBanner = "Select a folder containing this document to follow local links."
            return
        }
        pendingFolderGrantPrompt = PendingIOSFolderGrant(
            rawHref: rawHref,
            parts: parts,
            fragment: fragment,
            sourceIdentity: IOSSourceFileIdentity(
                url: url,
                displayName: doc.metadata.displayName,
                byteCount: doc.metadata.byteCount,
                contentSHA256: sha
            )
        )
    }

    private func resolveAndOpenNestedMarkdown(grant: IOSFolderGrant, parts: [String], fragment: String) {
        let currentBreadcrumbs = sceneSession.activeBreadcrumbs.isEmpty ? grant.sourceBreadcrumbs : sceneSession.activeBreadcrumbs
        switch sceneSession.folderResolver.resolveRelativeMarkdown(grant: grant, currentBreadcrumbs: currentBreadcrumbs, relativeParts: parts) {
        case .failed(let reason), .needsFolderGrant(let reason):
            statusBanner = reason
        case .resolved(let targetURL, let nextBreadcrumbs):
            loadNestedDocument(at: targetURL, grant: grant, breadcrumbs: nextBreadcrumbs, fragment: fragment)
        }
    }

    private func loadNestedDocument(at url: URL, grant: IOSFolderGrant, breadcrumbs: [String], fragment: String) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        activeLoadTask = Task {
            do {
                let loaded: MarkdownLoadResult
                if grant.isSecurityScoped {
                    loaded = try await Task.detached(priority: .userInitiated) {
                        try IOSSecurityScopedAccess.withAccess(to: grant.rootURL) { _ in
                            try IOSDocumentFileIO().loadDocument(at: url, origin: .documentPicker, access: .readOnly)
                        }
                    }.value
                } else {
                    loaded = try await fileIO.loadDocumentOffMainActor(at: url, origin: .launcher, access: .readOnly).value
                }
                guard !Task.isCancelled else { return }
                await commitRenderedResult(loaded, sourceURL: url, isNested: true, fragment: fragment, folderGrant: grant, breadcrumbs: breadcrumbs)
            } catch {
                guard !Task.isCancelled else { return }
                self.statusBanner = "Could not open linked Markdown document."
            }
        }
    }

    private func navigateHistory(forward: Bool) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        activeLoadTask = Task {
            let moved: Bool
            do {
                moved = forward ? try await sceneSession.navStack.goForward() : try await sceneSession.navStack.goBack()
            } catch {
                self.statusBanner = "Unable to navigate."
                return
            }
            self.syncNavigationAvailability()
            guard moved, let entry = self.sceneSession.navStack.current else { return }

            let cacheKey = IOSSnapshotCache<IOSCachedSceneSnapshot>.snapshotKey(for: entry.document)
            if let cached = self.sceneSession.snapshotCache.get(cacheKey) {
                self.applyRestoredSnapshot(cached, entry: entry)
                return
            }
            guard let url = URL(string: entry.uri), url.isFileURL else {
                self.statusBanner = "Unable to reload \(entry.displayName)."
                return
            }
            do {
                let loadWork = try await self.fileIO.loadDocumentOffMainActor(at: url, origin: .documentPicker, access: .readOnly)
                guard !Task.isCancelled else { return }
                let renderResult = await self.engine.renderDocumentOffMainActor(loadWork.value)
                guard !Task.isCancelled else { return }
                let sha = IOSSaveCopyFilenamePolicy.sha256Hex(Data(loadWork.value.source.utf8))
                let snapshot = IOSCachedSceneSnapshot(
                    loadResult: loadWork.value,
                    renderedBlocks: renderResult.renderedBlocks,
                    contentSHA256: sha,
                    folderGrant: self.sceneSession.activeFolderGrant,
                    breadcrumbs: [url.lastPathComponent]
                )
                self.sceneSession.snapshotCache.put(cacheKey, value: snapshot, bytes: snapshot.accountedBytes, documentKey: entry.documentKey)
                self.applyRestoredSnapshot(snapshot, entry: entry)
            } catch {
                self.statusBanner = "Failed to reload \(entry.displayName)."
            }
        }
    }

    private func preparePdfSaveCopyJob() -> PresentedSaveCopyJob? {
        guard let doc = activeDocument else {
            statusBanner = "Open a Markdown document first."
            return nil
        }
        let htmlData = IOSNeutralCopyHtmlRenderer.renderDocumentHTML(
            title: doc.metadata.displayName,
            markdownSource: doc.source
        )
        let htmlString = String(decoding: htmlData, as: UTF8.self)
        let pdfData = Self.renderHTMLToPDFData(html: htmlString)
        guard !pdfData.isEmpty else {
            statusBanner = "Could not render PDF copy."
            return nil
        }
        let staged = sceneSession.stagePdfSaveCopy(
            displayName: doc.metadata.displayName,
            markdownSource: doc.source,
            pdfData: pdfData
        )
        guard case .valid(let ticket) = staged else {
            if case .rejected(let reason) = staged { statusBanner = reason }
            return nil
        }
        let activeDocKey = sceneSession.navStack.current?.documentKey ?? doc.metadata.displayName
        let activeRev = sceneSession.navStack.current?.revision ?? activeContentSHA256
        guard case .valid(let verified) = sceneSession.saveCopyTickets.consume(
            ticketId: ticket.ticketId,
            activeDocumentKey: activeDocKey,
            activeRevision: activeRev
        ) else {
            statusBanner = "Document changed before PDF copy could be prepared."
            return nil
        }
        do {
            let tempFile = try IOSSaveCopyTempFile(ticket: verified)
            return PresentedSaveCopyJob(id: verified.ticketId, tempFile: tempFile, suggestedName: verified.suggestedName)
        } catch {
            statusBanner = "Could not create temporary PDF file."
            return nil
        }
    }

    private static func renderHTMLToPDFData(html: String) -> Data {
        let formatter = UIMarkupTextPrintFormatter(markupText: html)
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(formatter, startingAtPageAt: 0)
        let paperRect = CGRect(x: 0, y: 0, width: 595.2, height: 841.8)
        let printableRect = paperRect.insetBy(dx: 36, dy: 36)
        renderer.setValue(NSValue(cgRect: paperRect), forKey: "paperRect")
        renderer.setValue(NSValue(cgRect: printableRect), forKey: "printableRect")

        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, paperRect, nil)
        let count = max(1, renderer.numberOfPages)
        for index in 0..<count {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: index, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()
        return data as Data
    }

    private func prepareNeutralSaveCopyJob() -> PresentedSaveCopyJob? {
        guard let doc = activeDocument else {
            statusBanner = "Open a Markdown document first."
            return nil
        }
        let staged = sceneSession.stageNeutralSaveCopy(displayName: doc.metadata.displayName, markdownSource: doc.source)
        guard case .valid(let ticket) = staged else {
            if case .rejected(let reason) = staged { statusBanner = reason }
            return nil
        }
        let activeDocKey = sceneSession.navStack.current?.documentKey ?? doc.metadata.displayName
        let activeRev = sceneSession.navStack.current?.revision ?? activeContentSHA256
        guard case .valid(let verified) = sceneSession.saveCopyTickets.consume(
            ticketId: ticket.ticketId,
            activeDocumentKey: activeDocKey,
            activeRevision: activeRev
        ) else {
            statusBanner = "Document changed before copy could be prepared."
            return nil
        }
        do {
            let tempFile = try IOSSaveCopyTempFile(ticket: verified)
            return PresentedSaveCopyJob(id: verified.ticketId, tempFile: tempFile, suggestedName: verified.suggestedName)
        } catch {
            statusBanner = "Could not create temporary copy file."
            return nil
        }
    }

    private func commitRenderedResult(
        _ loadResult: MarkdownLoadResult,
        sourceURL: URL?,
        isNested: Bool,
        fragment: String,
        folderGrant: IOSFolderGrant?,
        breadcrumbs: [String]
    ) async {
        let renderResult = await engine.renderDocumentOffMainActor(loadResult)
        guard !Task.isCancelled else { return }

        let sha = IOSSaveCopyFilenamePolicy.sha256Hex(Data(loadResult.source.utf8))
        let docKey = sourceURL?.standardizedFileURL.path ?? loadResult.handle.identifier
        let navDoc = IOSNavDocument(
            documentKey: docKey,
            uri: sourceURL?.absoluteString ?? loadResult.handle.identifier,
            displayName: loadResult.metadata.displayName,
            revision: sha,
            grantRef: folderGrant?.rootURL.path,
            access: loadResult.handle.access == .readWrite ? .write : .read
        )

        let committed: Bool
        do {
            committed = isNested
                ? try await sceneSession.navStack.navigateNested(navDoc)
                : try await sceneSession.navStack.openRoot(navDoc)
        } catch {
            self.statusBanner = "Navigation history is full. Open a new root document."
            return
        }
        guard committed, let entry = sceneSession.navStack.current else { return }

        let snapshot = IOSCachedSceneSnapshot(
            loadResult: loadResult,
            renderedBlocks: renderResult.renderedBlocks,
            contentSHA256: sha,
            folderGrant: folderGrant,
            breadcrumbs: breadcrumbs
        )
        let cacheKey = IOSSnapshotCache<IOSCachedSceneSnapshot>.snapshotKey(for: navDoc)
        sceneSession.snapshotCache.put(cacheKey, value: snapshot, bytes: snapshot.accountedBytes, documentKey: docKey)

        activeDocumentURL = sourceURL
        applyRestoredSnapshot(snapshot, entry: entry)
        if !fragment.isEmpty { seekToFragment(fragment) }
    }

    private func applyRestoredSnapshot(_ snapshot: IOSCachedSceneSnapshot, entry: IOSNavEntry) {
        let fences = DiagramFenceCodec.extractDiagramFences(from: snapshot.loadResult.source)
        activeVisitID = entry.visitId
        activeDocument = snapshot.loadResult
        activeContentSHA256 = snapshot.contentSHA256
        if let url = URL(string: entry.uri), url.isFileURL { activeDocumentURL = url }
        sceneSession.setFolderGrant(snapshot.folderGrant, breadcrumbs: snapshot.breadcrumbs)
        diagramFences = fences
        for fence in fences {
            let key = diagramKey(for: fence.index)
            if diagramSessions[key] == nil { diagramSessions[key] = DiagramBridgeSession(isReadOnly: true) }
        }
        isSearchVisible = false
        searchQuery = ""
        scrollAnchorToRestore = entry.anchor
        scrollRestoreGeneration &+= 1
        syncNavigationAvailability()

        let ready = engine.readyState(
            loadResult: snapshot.loadResult,
            renderedBlocks: snapshot.renderedBlocks,
            selectedFontTier: screenState.selectedFontTier,
            themeScheme: screenState.themeScheme
        )
        screenState = IOSReaderScreenState(
            readerState: ready.readerState,
            title: ready.title,
            subtitle: nil,
            access: ready.access,
            selectedFontTier: ready.selectedFontTier,
            themeScheme: ready.themeScheme,
            recentDocuments: recentStore.records.map(IOSRecentDocumentSummary.init(record:)),
            renderedBlocks: ready.renderedBlocks,
            isOpenActionAvailable: true,
            isSearchAvailable: ready.isSearchAvailable
        )
    }
}
