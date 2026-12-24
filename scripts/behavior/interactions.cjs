const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function inspect(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sites = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      const events = [];
      let id = '';
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) continue;
        const name = attr.name.getText(tree);
        if (
          /^on(Press|LongPress|Change|ValueChange|Select|Submit|Toggle|Swipe|Dismiss|Confirm|Cancel|Remove|Retry|Save|Delete|Tap)/.test(
            name,
          )
        ) {
          const value = attr.initializer;
          const ref = value && ts.isJsxExpression(value) && value.expression;
          events.push(
            name +
              (ref && (ts.isIdentifier(ref) || ts.isPropertyAccessExpression(ref))
                ? '=' + ref.getText(tree)
                : ''),
          );
        }
        if (name === 'testID' && attr.initializer && ts.isStringLiteral(attr.initializer))
          id = '#' + attr.initializer.text;
      }
      if (
        events.length ||
        /^(Pressable|PressScaleTouchable|TextInput|GestureDetector|Touchable\w+|Switch|Link|Button|AppButton|IconButton|AppInput|AppInputField|AppToggle|AppSegmentedControl|AppTabs|SwipeToRemove)$/.test(
          tag,
        )
      ) {
        sites.push({
          key: tag + id + ':' + events.sort().join(','),
          line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1,
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return sites;
}

function scan() {
  const files = {};
  for (const root of ['app', 'src']) {
    for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
      const file = path.join(root, name).split(path.sep).join('/');
      if (!file.endsWith('.tsx') || /(__tests__|\/testing\/|\.(test|spec)\.tsx$)/.test(file))
        continue;
      const sites = inspect(file, fs.readFileSync(file, 'utf8'));
      if (sites.length) files[file] = sites;
    }
  }
  return files;
}
function snapshot(files) {
  return Object.fromEntries(
    Object.entries(files).map(([file, sites]) => [file, sites.map(site => site.key).sort()]),
  );
}
function changes(files, baseline) {
  const current = snapshot(files);
  return [...new Set([...Object.keys(current), ...Object.keys(baseline)])].filter(
    file => JSON.stringify(current[file]) !== JSON.stringify(baseline[file]),
  );
}
if (require.main === module) {
  const files = scan();
  const target = path.join(__dirname, 'interactions.json');
  if (process.argv.includes('--update'))
    fs.writeFileSync(target, JSON.stringify(snapshot(files), null, 2) + '\n');
  const changed = changes(files, JSON.parse(fs.readFileSync(target, 'utf8')));
  fs.mkdirSync('coverage', { recursive: true });
  fs.writeFileSync('coverage/interactions.json', JSON.stringify({ files, changed }, null, 2));
  console.log(
    Object.values(files).flat().length,
    'JSX interaction sites in',
    Object.keys(files).length,
    'files (inventory only)',
  );
  if (changed.length) {
    console.error(
      'Review changed interactions, then run bun run behavior:interactions --update and inspect the diff:',
      changed,
    );
    process.exitCode = 1;
  }
}
module.exports = { inspect, changes, snapshot };
