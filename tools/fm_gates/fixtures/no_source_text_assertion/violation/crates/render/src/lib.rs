pub fn render() -> u32 { 1 }

#[cfg(test)]
mod tests {
    #[test]
    fn shell_mentions_csp() {
        let src = std::fs::read_to_string("../../ui/src/markdown.ts").unwrap();
        assert!(src.contains("Content-Security-Policy"));
    }
}
