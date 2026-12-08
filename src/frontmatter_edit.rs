use serde_yaml::{Mapping, Value};
use std::ops::Range;

// ============ Minimal frontmatter edits ============
// Saves change only the top-level entries whose value changed. Untouched
// entries keep their exact text: spelling (`1.10`, quotes, flow or block
// lists), comments and line endings. Removed entries lose their lines, new
// ones are appended after the last entry.
//
// Each entry is read on its own to tell whether its value changed. The result
// is parsed again and must read as exactly the desired mapping; if anything
// does not fit this scheme (anchors, complex keys, a flow mapping at the top
// level, duplicate keys), the whole block is serialized as before.
//
// Comment lines at column 0 and blank lines between entries are kept. A
// comment inside a changed entry, or after its value on the same line, goes
// with the old value.

/// Byte range of the YAML text between the opening and the closing `---` line,
/// or `None` without a closed frontmatter. Same rules as `parser::body_offset`.
pub fn yaml_range(content: &str) -> Option<Range<usize>> {
    let mut lines = content.split_inclusive('\n');
    let first = lines.next()?;
    if first.trim() != "---" {
        return None;
    }
    let start = first.len();
    let mut at = start;
    for line in lines {
        if line.trim() == "---" {
            return Some(start..at);
        }
        at += line.len();
    }
    None
}

/// `yaml` (the text between the delimiters) changed so that it reads as
/// `desired`. Falls back to a full serialization where a minimal edit is not
/// possible.
pub fn edit(yaml: &str, desired: &Mapping) -> Result<String, String> {
    if let Some(edited) = minimal(yaml, desired) {
        return Ok(edited);
    }
    let full = serde_yaml::to_string(desired).map_err(|e| format!("Frontmatter konnte nicht generiert werden: {e}"))?;
    // serde_yaml writes `{}` for an empty mapping; an empty block is the same.
    Ok(if desired.is_empty() { String::new() } else { full })
}

enum Piece<'a> {
    // Blank lines and comments at column 0 between entries.
    Loose(&'a str),
    Entry { text: &'a str, key: Value, value: Value },
}

fn minimal(yaml: &str, desired: &Mapping) -> Option<String> {
    let pieces = split(yaml)?;
    let crlf = yaml.contains("\r\n");
    let mut out = String::with_capacity(yaml.len() + 64);
    let mut seen = Mapping::new();
    for piece in &pieces {
        match piece {
            Piece::Loose(text) => out.push_str(text),
            Piece::Entry { text, key, value } => {
                if seen.insert(key.clone(), Value::Null).is_some() {
                    return None;
                }
                match desired.get(key) {
                    None => {}
                    Some(new) if new == value => out.push_str(text),
                    Some(new) => out.push_str(&entry(key, new, crlf)?),
                }
            }
        }
    }
    for (key, value) in desired {
        if !seen.contains_key(key) {
            if !out.is_empty() && !out.ends_with('\n') {
                out.push_str(if crlf { "\r\n" } else { "\n" });
            }
            out.push_str(&entry(key, value, crlf)?);
        }
    }
    let reread = if out.trim().is_empty() {
        Mapping::new()
    } else {
        serde_yaml::from_str::<Mapping>(&out).ok()?
    };
    (reread == *desired).then_some(out)
}

// Splits the block into top-level entries and the loose lines between them.
// An entry is a line at column 0 with its key, then every line that is
// indented or a sequence item at column 0 (`- tom`, as serde_yaml writes
// lists). Blank lines followed by such a line belong to the entry (a literal
// block with an empty line).
fn split(yaml: &str) -> Option<Vec<Piece<'_>>> {
    let mut pieces = Vec::new();
    // Start of the current entry and the end of its last own line.
    let mut entry: Option<(usize, usize)> = None;
    // Start of blank lines and comments not yet given to an entry or left loose.
    let mut pending: Option<usize> = None;
    let mut at = 0;
    for line in yaml.split_inclusive('\n') {
        let start = at;
        at += line.len();
        let bare = line.trim_end_matches(['\r', '\n']);
        if bare.trim().is_empty() || bare.starts_with('#') {
            pending.get_or_insert(start);
            continue;
        }
        let continues = bare.starts_with([' ', '\t']) || bare == "-" || bare.starts_with("- ");
        if continues {
            let (_, end) = entry.as_mut()?;
            *end = at;
            pending = None;
            continue;
        }
        if let Some((from, to)) = entry.take() {
            pieces.push(parsed(&yaml[from..to])?);
        }
        if let Some(from) = pending.take() {
            pieces.push(Piece::Loose(&yaml[from..start]));
        }
        entry = Some((start, at));
    }
    if let Some((from, to)) = entry {
        pieces.push(parsed(&yaml[from..to])?);
        if to < yaml.len() {
            pieces.push(Piece::Loose(&yaml[to..]));
        }
    } else if !yaml.is_empty() {
        pieces.push(Piece::Loose(yaml));
    }
    Some(pieces)
}

fn parsed(text: &str) -> Option<Piece<'_>> {
    let mapping = serde_yaml::from_str::<Mapping>(text).ok()?;
    let mut entries = mapping.into_iter();
    let (key, value) = entries.next()?;
    entries.next().is_none().then_some(Piece::Entry { text, key, value })
}

fn entry(key: &Value, value: &Value, crlf: bool) -> Option<String> {
    let mut one = Mapping::new();
    one.insert(key.clone(), value.clone());
    let text = serde_yaml::to_string(&one).ok()?;
    Some(if crlf { text.replace('\n', "\r\n") } else { text })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mapping(yaml: &str) -> Mapping {
        serde_yaml::from_str(yaml).unwrap()
    }

    fn with(yaml: &str, key: &str, value: Value) -> Mapping {
        let mut m = mapping(yaml);
        m.insert(Value::String(key.into()), value);
        m
    }

    fn without(yaml: &str, key: &str) -> Mapping {
        let mut m = mapping(yaml);
        m.remove(Value::String(key.into()));
        m
    }

    fn s(v: &str) -> Value {
        Value::String(v.into())
    }

    #[test]
    fn untouched_entries_keep_their_text() {
        let yaml = "type: scene   # a comment\nid: scene-1\nversion: 1.10\ncharacters: [tom, felix]\ntitle: 'Old'\n";
        let out = edit(yaml, &with(yaml, "title", s("New"))).unwrap();
        assert_eq!(out, "type: scene   # a comment\nid: scene-1\nversion: 1.10\ncharacters: [tom, felix]\ntitle: New\n");
    }

    #[test]
    fn unchanged_mapping_is_byte_for_byte() {
        let yaml = "# heading comment\ntype: scene\n\nchars:\n  - tom   # lead\n  - felix\nnote: |\n  line one\n\n  line two\n# end\n";
        assert_eq!(edit(yaml, &mapping(yaml)).unwrap(), yaml);
    }

    #[test]
    fn comments_between_entries_survive_a_change() {
        let yaml = "type: scene\n# who is there\ncharacters:\n- tom\n- felix\n\n# where\nlocation: bar\n";
        let mut desired = mapping(yaml);
        desired.insert(s("characters"), serde_yaml::to_value(vec!["tom"]).unwrap());
        let out = edit(yaml, &desired).unwrap();
        assert_eq!(out, "type: scene\n# who is there\ncharacters:\n- tom\n\n# where\nlocation: bar\n");
    }

    #[test]
    fn a_removed_entry_loses_its_lines_only() {
        let yaml = "type: event\ndate: '2026-01-02'\ndescription: >\n  folded\n  text\ncategory: Politik\n";
        let out = edit(yaml, &without(yaml, "description")).unwrap();
        assert_eq!(out, "type: event\ndate: '2026-01-02'\ncategory: Politik\n");
    }

    #[test]
    fn a_new_entry_goes_after_the_last_one() {
        let yaml = "type: scene\nid: s1\n# trailing comment\n";
        let out = edit(yaml, &with(yaml, "selected-version", s("v2"))).unwrap();
        assert_eq!(out, "type: scene\nid: s1\n# trailing comment\nselected-version: v2\n");
    }

    #[test]
    fn crlf_stays_crlf() {
        let yaml = "type: scene\r\nid: s1\r\ntitle: Old\r\n";
        let out = edit(yaml, &with(&yaml.replace('\r', ""), "title", s("New: with colon"))).unwrap();
        assert_eq!(out, "type: scene\r\nid: s1\r\ntitle: 'New: with colon'\r\n");
    }

    #[test]
    fn a_multiline_value_is_written_whole() {
        let yaml = "type: event\ndescription: short\n";
        let out = edit(yaml, &with(yaml, "description", s("first\nsecond"))).unwrap();
        assert_eq!(mapping(&out), with(yaml, "description", s("first\nsecond")));
        assert!(out.starts_with("type: event\n"));
    }

    #[test]
    fn anchors_fall_back_to_a_full_serialization() {
        let yaml = "a: &x one\nb: *x\nc: keep\n";
        let desired = with(yaml, "c", s("changed"));
        let out = edit(yaml, &desired).unwrap();
        assert_eq!(mapping(&out), desired);
        assert!(!out.contains('&'));
    }

    #[test]
    fn a_top_level_flow_mapping_falls_back() {
        let yaml = "{type: scene, id: s1}\n";
        let desired = with(yaml, "id", s("s2"));
        assert_eq!(mapping(&edit(yaml, &desired).unwrap()), desired);
    }

    #[test]
    fn an_empty_block_gets_entries() {
        let mut desired = Mapping::new();
        desired.insert(s("type"), s("scene"));
        assert_eq!(edit("", &desired).unwrap(), "type: scene\n");
        assert_eq!(edit("type: scene\n", &Mapping::new()).unwrap(), "");
    }

    #[test]
    fn yaml_range_matches_the_delimiters() {
        let content = "---\r\ntype: scene\r\n---\r\nbody";
        assert_eq!(&content[yaml_range(content).unwrap()], "type: scene\r\n");
        assert_eq!(yaml_range("---\nopen\n"), None);
        assert_eq!(yaml_range("no frontmatter"), None);
        let empty = "---\n---\n";
        assert_eq!(yaml_range(empty), Some(4..4));
    }
}
