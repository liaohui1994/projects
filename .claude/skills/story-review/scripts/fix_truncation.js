const fs = require('fs');
const content = fs.readFileSync('check-degeneration.js', 'utf8');

// Find the isEndMarker function and replace its regex
// The function has this structure (CRLF):
//   return /^\\*?【...】\\*?$/.test(trimmed) ||
// We need to change it to allow ** on both sides:
//   return /^(?:\\*\\*)?【...】(?:\\*\\*)?$/.test(trimmed) ||
// OR simply make the whole marker more permissive
const oldPattern = /\/\^\\\[\\\*\]\?【\(本集完\|钩子\|全书完\|全书终\|本章完\|章完\)】\[\\\*\]\?\$\//;
const newRegex = "/^(?:\\\\*\\\\*)?【(本集完|钩子|全书完|全书终|本章完|章完)】(?:\\\\*\\\\*)?$/";

if (oldPattern.test(content)) {
  const newContent = content.replace(
    /^\*?\\\[\\\*\]\?【\(本集完\|钩子\|全书完\|全书终\|本章完\|章完\)】\[\\\*\]\?\$\//m,
    "/^(?:\\\\*\\\\*)?【(本集完|钩子|全书完|全书终|本章完|章完)】(?:\\\\*\\\\*)?$/"
  );
  fs.writeFileSync('check-degeneration.js', newContent, 'utf8');
  console.log('Updated regex OK');
} else {
  console.log('Pattern not matched - using direct index replace');
  // Find the function start and replace from there
  const funcStart = content.indexOf('function isEndMarker(trimmed)');
  if (funcStart >= 0) {
    // Find the closing } of this function
    let braceCount = 0;
    let started = false;
    let endIdx = funcStart;
    for (let i = funcStart; i < content.length; i++) {
      if (content[i] === '{') { braceCount++; started = true; }
      if (content[i] === '}') { braceCount--; }
      if (started && braceCount === 0) { endIdx = i + 1; break; }
    }
    const newFunc = `function isEndMarker(trimmed) {
  return /^(?:\\*\\*)?【(本集完|钩子|全书完|全书终|本章完|章完)】(?:\\*\\*)?$/.test(trimmed) ||
    trimmed === '# 全书终' || trimmed === '# 全书完';
}`;
    const final = content.slice(0, funcStart) + newFunc + content.slice(endIdx);
    fs.writeFileSync('check-degeneration.js', final, 'utf8');
    console.log('Replaced via index method OK');
  }
}
