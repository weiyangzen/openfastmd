use std::fmt;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CandidateSource {
    ExplorerSelection,
    ExplorerShellItem,
    TestFixture,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SelectionCandidate {
    LocalPath {
        path: PathBuf,
        source: CandidateSource,
    },
    UnsupportedItem {
        description: String,
        source: CandidateSource,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AcceptedMarkdownPath {
    path: PathBuf,
    source: CandidateSource,
}

impl AcceptedMarkdownPath {
    pub fn new(path: PathBuf, source: CandidateSource) -> Self {
        Self { path, source }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn source(&self) -> &CandidateSource {
        &self.source
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SelectionRejection {
    UnsupportedItem {
        description: String,
        source: CandidateSource,
    },
    RelativePath {
        path: PathBuf,
        source: CandidateSource,
    },
    MissingPath {
        path: PathBuf,
        source: CandidateSource,
    },
    Directory {
        path: PathBuf,
        source: CandidateSource,
    },
    UnsupportedExtension {
        path: PathBuf,
        extension: Option<String>,
        source: CandidateSource,
    },
}

impl fmt::Display for SelectionRejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedItem { description, source } => {
                write!(f, "unsupported selection from {source:?}: {description}")
            }
            Self::RelativePath { path, source } => {
                write!(f, "relative path rejected from {source:?}: {}", path.display())
            }
            Self::MissingPath { path, source } => {
                write!(f, "missing path from {source:?}: {}", path.display())
            }
            Self::Directory { path, source } => {
                write!(f, "directory rejected from {source:?}: {}", path.display())
            }
            Self::UnsupportedExtension {
                path,
                extension,
                source,
            } => {
                write!(
                    f,
                    "unsupported extension from {source:?}: {} ({})",
                    path.display(),
                    extension.as_deref().unwrap_or("none")
                )
            }
        }
    }
}

impl std::error::Error for SelectionRejection {}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WindowsMarkdownFilter;

impl WindowsMarkdownFilter {
    pub fn new() -> Self {
        Self
    }

    pub fn accept_candidate(
        &self,
        candidate: SelectionCandidate,
    ) -> Result<AcceptedMarkdownPath, SelectionRejection> {
        match candidate {
            SelectionCandidate::LocalPath { path, source } => self.accept_local_path(path, source),
            SelectionCandidate::UnsupportedItem { description, source } => {
                Err(SelectionRejection::UnsupportedItem { description, source })
            }
        }
    }

    pub fn accept_local_path(
        &self,
        path: PathBuf,
        source: CandidateSource,
    ) -> Result<AcceptedMarkdownPath, SelectionRejection> {
        if !path.is_absolute() {
            return Err(SelectionRejection::RelativePath { path, source });
        }
        if !path.exists() {
            return Err(SelectionRejection::MissingPath { path, source });
        }
        if path.is_dir() {
            return Err(SelectionRejection::Directory { path, source });
        }
        let extension = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(ToOwned::to_owned);
        if !extension
            .as_deref()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
        {
            return Err(SelectionRejection::UnsupportedExtension {
                path,
                extension,
                source,
            });
        }
        Ok(AcceptedMarkdownPath::new(path, source))
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static SEQ: AtomicU64 = AtomicU64::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn create() -> Self {
            let seq = SEQ.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "fastmd-win-filter-{}-{seq}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("temp dir");
            Self(root)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn accepts_local_md_and_rejects_directories_and_other_extensions() {
        let dir = TempDir::create();
        let md = dir.path().join("README.MD");
        let txt = dir.path().join("notes.txt");
        let md_dir = dir.path().join("folder.md");
        fs::write(&md, "# Hi").expect("write md");
        fs::write(&txt, "hi").expect("write txt");
        fs::create_dir_all(&md_dir).expect("create dir");

        let filter = WindowsMarkdownFilter::new();
        assert!(filter
            .accept_candidate(SelectionCandidate::LocalPath {
                path: md,
                source: CandidateSource::TestFixture,
            })
            .is_ok());
        assert!(matches!(
            filter.accept_candidate(SelectionCandidate::LocalPath {
                path: txt,
                source: CandidateSource::TestFixture,
            }),
            Err(SelectionRejection::UnsupportedExtension { .. })
        ));
        assert!(matches!(
            filter.accept_candidate(SelectionCandidate::LocalPath {
                path: md_dir,
                source: CandidateSource::TestFixture,
            }),
            Err(SelectionRejection::Directory { .. })
        ));
    }
}
