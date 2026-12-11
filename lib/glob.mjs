// Turns a file pattern into a RegExp. Without a slash the pattern names a file in any directory; with one it is a path from the repository root.
// `*` stays within one path segment, `**` spans directories, `?` is a single character.
export function globToRegExp(glob) {
  const pattern = glob.replace(/^\//, "");
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      const dirs = pattern[i + 2] === "/";
      source += dirs ? "(?:.*/)?" : ".*";
      i += dirs ? 2 : 1;
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${glob.includes("/") ? "^" : "(?:^|/)"}${source}$`);
}
