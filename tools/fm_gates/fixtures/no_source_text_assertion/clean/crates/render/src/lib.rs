pub fn render() -> u32 { 1 }

#[cfg(test)]
mod tests {
    #[test]
    fn renders() { assert_eq!(super::render(), 1); }
}
