import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const relative = (file) => path.relative(root, file).split(path.sep).join('/');
const ignored = /(?:^|\/)(?:__tests__|__mocks__|node_modules)(?:\/|$)|\.(?:test|spec|stories)\.[jt]sx?$/;
function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (ignored.test(relative(file))) return [];
    return entry.isDirectory() ? files(file) : /\.[jt]sx?$/.test(file) ? [file] : [];
  });
}
const paths = [...files('app'), ...files('src')].map((file) => path.resolve(file));
const configPath = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options;
const program = ts.createProgram(paths, { ...options, noEmit: true });
const checker = program.getTypeChecker();
const format = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
const metadataDir = path.resolve(root, 'docs/components/metadata');
const metadata = new Map();
if (fs.existsSync(metadataDir)) {
  for (const filename of fs.readdirSync(metadataDir).filter((name) => name.endsWith('.json')).sort()) {
    const entries = JSON.parse(fs.readFileSync(path.join(metadataDir, filename), 'utf8'));
    for (const [id, value] of Object.entries(entries)) {
      if (!value || typeof value.purpose !== 'string' || !value.purpose.trim()) {
        throw new Error(`${filename} has no purpose for ${id}`);
      }
      if (metadata.has(id)) throw new Error(`Duplicate catalog purpose for ${id}`);
      metadata.set(id, value);
    }
  }
}

const examples = {
  Box: "import { Box } from '@/src/design-system';\n\n<Box padding=\"md\">{children}</Box>",
  Stack: "import { Stack } from '@/src/design-system';\n\n<Stack gap=\"md\">{children}</Stack>",
  Inline: "import { Inline } from '@/src/design-system';\n\n<Inline gap=\"sm\">{children}</Inline>",
  AppButton: "import { AppButton } from '@/src/components/core';\n\n<AppButton onPress={handleSave}>Save</AppButton>",
  AppCard: "import { AppCard } from '@/src/components/core';\n\n<AppCard padding=\"md\">{children}</AppCard>",
  useTheme: "import { useTheme } from '@/src/hooks/use-theme';\n\nconst { theme } = useTheme();\nconst backgroundColor = theme.background;",
  useDateRangeFilter: "import { useDateRangeFilter } from '@/src/hooks/useDateRangeFilter';\n\nconst { dateRange, showPicker, setFilter } = useDateRangeFilter();",
  formatDate: "import { formatDate } from '@/src/utils/dateFormatting';\n\nconst label = formatDate(Date.now());",
};
const purposes = {
  Box: 'A themed View with spacing, layout, color, and border props.',
  Stack: 'Arranges children in a configurable direction using Box layout props.',
  Inline: 'Arranges children in a horizontal layout.',
  useTheme: 'Returns the current theme, fonts, tokens, and color helpers.',
};
const categories = ['Design system / core', 'Shared patterns', 'Feature-specific', 'Route screens', 'Hooks', 'Utilities'];
function definitions(type, location, signatureText = '') {
  const found = new Map();
  const seen = new Set();
  function visitSymbol(symbol) {
    if (!symbol || seen.has(symbol)) return;
    seen.add(symbol);
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    for (const decl of symbol.declarations ?? []) {
      const file = relative(decl.getSourceFile().fileName);
      if (file.startsWith('../') || file.includes('node_modules/') || !/^(src|app)\//.test(file)) continue;
      if (!ts.isTypeAliasDeclaration(decl) && !ts.isInterfaceDeclaration(decl) && !ts.isEnumDeclaration(decl)) continue;
      found.set(`${file}:${decl.pos}`, `// ${file}\n${decl.getText()}`);
      function scan(node) {
        if (ts.isTypeReferenceNode(node)) visitSymbol(checker.getSymbolAtLocation(node.typeName));
        else if (ts.isExpressionWithTypeArguments(node)) visitSymbol(checker.getSymbolAtLocation(node.expression));
        ts.forEachChild(node, scan);
      }
      scan(decl);
    }
  }
  function visitType(item) {
    if (!item || seen.has(item)) return;
    seen.add(item);
    visitSymbol(item.aliasSymbol);
    visitSymbol(item.symbol);
    for (const nested of [...(item.types ?? []), ...(item.aliasTypeArguments ?? []), ...(item.typeArguments ?? [])]) visitType(nested);
  }
  visitType(type);
  for (const name of signatureText.match(/[A-Za-z_$][\w$]*/g) ?? []) {
    visitSymbol(checker.resolveName(name, location, ts.SymbolFlags.Type, false));
  }
  for (const property of checker.getPropertiesOfType(type)) {
    const decl = property.valueDeclaration ?? property.declarations?.[0];
    if (decl && ts.isParameter(decl)) continue;
    if (decl?.type) {
      function scan(node) {
        if (ts.isTypeReferenceNode(node)) visitSymbol(checker.getSymbolAtLocation(node.typeName));
        ts.forEachChild(node, scan);
      }
      scan(decl.type);
    }
  }
  return [...found.values()].join('\n\n');
}
function signature(type, location) {
  const calls = checker.getSignaturesOfType(type, ts.SignatureKind.Call);
  return calls.length ? calls.map((item) => checker.signatureToString(item, location, format)).join('\n') : checker.typeToString(type, location, format);
}
function literalVariants(type, location) {
  return checker.getPropertiesOfType(type).flatMap((prop) => {
    const decl = prop.valueDeclaration ?? prop.declarations?.[0] ?? location;
    const propType = checker.getTypeOfSymbolAtLocation(prop, decl);
    const parts = propType.isUnion() ? propType.types : [propType];
    const literals = parts.filter((part) => part.isStringLiteral() || part.isNumberLiteral() || (part.flags & ts.TypeFlags.BooleanLiteral));
    return literals.length ? [`${prop.name}: ${literals.map((part) => checker.typeToString(part, decl, format)).join(' | ')}`] : [];
  });
}
function humanize(value) {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
}
function featureContext(sourcePath) {
  const feature = sourcePath.match(/^src\/features\/([^/]+)/)?.[1];
  if (feature) return `${humanize(feature)} feature`;
  const folder = sourcePath.match(/^src\/(?:components|design-system)\/([^/]+)/)?.[1];
  return folder ? `${humanize(folder)} UI` : 'shared app code';
}
function inferPurpose(name, kind, sourcePath) {
  const context = featureContext(sourcePath);
  if (kind === 'hook') {
    const details = [
      ['ViewModel', 'screen state and callbacks'],
      ['Actions', 'action callbacks'],
      ['Data', 'feature data'],
      ['Prefs', 'user preferences'],
      ['Preferences', 'user preferences'],
      ['State', 'state and state updates'],
      ['List', 'list data and interactions'],
    ];
    const match = details.find(([suffix]) => name.endsWith(suffix));
    const subject = humanize(name.replace(/^use/, '').replace(/(?:ViewModel|Actions|Data|Prefs|Preferences|State|List|View)$/, ''));
    const behavior = match?.[1] ?? 'state and behavior';
    return `Provides ${behavior} for ${subject} in the ${context}.`;
  }
  if (kind === 'component') {
    const roles = [
      ['Screen', 'screen'], ['View', 'view'], ['Modal', 'modal'], ['Sheet', 'sheet'],
      ['Dialog', 'dialog'], ['Picker', 'picker'], ['Chart', 'chart'], ['Tooltip', 'tooltip'],
      ['Provider', 'provider'], ['Form', 'form'], ['Section', 'section'], ['Header', 'header'],
      ['List', 'list'], ['Row', 'row'], ['Card', 'card'], ['Button', 'button'],
      ['Badge', 'badge'], ['Panel', 'panel'], ['Content', 'content'],
    ];
    const role = roles.find(([suffix]) => name.endsWith(suffix));
    const subject = humanize(role ? name.slice(0, -role[0].length) : name) || humanize(name);
    const descriptions = {
      screen: `Renders the ${subject} screen for the ${context}.`,
      view: `Renders the ${subject} view for the ${context}.`,
      modal: `Presents a modal for ${subject} in the ${context}.`,
      sheet: `Presents a sheet for ${subject} in the ${context}.`,
      dialog: `Presents a dialog for ${subject} in the ${context}.`,
      picker: `Lets users choose ${subject} in the ${context}.`,
      chart: `Visualizes ${subject} data for the ${context}.`,
      tooltip: `Shows contextual details for ${subject} in the ${context}.`,
      provider: `Provides ${subject} context to child components in the ${context}.`,
      form: `Collects or edits ${subject} data in the ${context}.`,
      section: `Renders the ${subject} section in the ${context}.`,
      header: `Renders the ${subject} header in the ${context}.`,
      list: `Renders a list of ${subject} items in the ${context}.`,
      row: `Renders a ${subject} row in the ${context}.`,
      card: `Displays ${subject} information in a card for the ${context}.`,
      button: `Provides an action button for ${subject} in the ${context}.`,
      badge: `Displays a ${subject} badge in the ${context}.`,
      panel: `Renders the ${subject} panel in the ${context}.`,
      content: `Renders ${subject} content for the ${context}.`,
    };
    return role ? descriptions[role[1]] : `Renders ${subject} UI in the ${context}.`;
  }
  const word = humanize(name);
  if (name.startsWith('shouldShow')) return `Determines whether ${humanize(name.slice('shouldShow'.length))} should be shown in the ${context}.`;
  if (name.startsWith('canShow')) return `Determines whether ${humanize(name.slice('canShow'.length))} can be shown in the ${context}.`;
  const match = name.match(/^(format|filter|sort|compute|calculate|build|create|make|parse|resolve|derive|extract|group|map|count|validate|sanitize|convert|to|get|is|has|should|can|present|select|match|show|handle)(.+)$/);
  if (!match) {
    const suffixes = [
      ['ForProgress', (subject) => `Returns ${subject} used to track progress in the ${context}.`],
      ['NeedsAttention', (subject) => `Reports whether ${subject} needs attention in the ${context}.`],
      ['Presentation', (subject) => `Builds presentation data for ${subject} in the ${context}.`],
      ['Templates', (subject) => `Builds templates for ${subject} in the ${context}.`],
      ['Labels', (subject) => `Returns labels for ${subject} in the ${context}.`],
      ['Options', (subject) => `Builds options for ${subject} in the ${context}.`],
      ['Color', (subject) => `Returns a color for ${subject} in the ${context}.`],
      ['Total', (subject) => `Computes a total for ${subject} in the ${context}.`],
      ['Count', (subject) => `Counts ${subject} in the ${context}.`],
      ['Geometry', (subject) => `Computes geometry for ${subject} in the ${context}.`],
      ['Layout', (subject) => `Computes layout for ${subject} in the ${context}.`],
      ['Path', (subject) => `Builds a path for ${subject} in the ${context}.`],
      ['Velocity', (subject) => `Computes velocity for ${subject} in the ${context}.`],
      ['Policy', (subject) => `Evaluates the ${subject} policy in the ${context}.`],
      ['Config', (subject) => `Returns configuration for ${subject} in the ${context}.`],
      ['Actions', (subject) => `Builds actions for ${subject} in the ${context}.`],
      ['Rows', (subject) => `Builds rows for ${subject} in the ${context}.`],
      ['Summary', (subject) => `Builds a summary for ${subject} in the ${context}.`],
      ['Header', (subject) => `Builds a header for ${subject} in the ${context}.`],
      ['Status', (subject) => `Resolves status for ${subject} in the ${context}.`],
    ];
    const suffix = suffixes.find(([ending]) => name.endsWith(ending));
    if (suffix) return suffix[1](humanize(name.slice(0, -suffix[0].length)));
    return `Provides ${word} data or behavior for the ${context}.`;
  }
  const [, verb, rest] = match;
  const subject = humanize(rest);
  const descriptions = {
    format: `Formats ${subject} for the ${context}.`,
    filter: `Filters ${subject} using the supplied criteria for the ${context}.`,
    sort: `Sorts ${subject} for the ${context}.`,
    compute: `Computes ${subject} from the supplied values for the ${context}.`,
    calculate: `Calculates ${subject} from the supplied values for the ${context}.`,
    build: `Builds ${subject} data from the supplied inputs for the ${context}.`,
    create: `Creates ${subject} data from the supplied inputs for the ${context}.`,
    make: `Creates ${subject} data from the supplied inputs for the ${context}.`,
    parse: `Parses ${subject} from the supplied value for the ${context}.`,
    resolve: `Resolves ${subject} from the supplied values for the ${context}.`,
    derive: `Derives ${subject} from the supplied data for the ${context}.`,
    extract: `Extracts ${subject} from the supplied data for the ${context}.`,
    group: `Groups ${subject} by the supplied key for the ${context}.`,
    map: `Maps ${subject} into the shape needed by the ${context}.`,
    count: `Counts ${subject} for the ${context}.`,
    validate: `Checks whether ${subject} meets the requirements for the ${context}.`,
    sanitize: `Normalizes ${subject} before the ${context} uses it.`,
    convert: `Converts ${subject} for the ${context}.`,
    to: `Converts values to ${subject} for the ${context}.`,
    get: `Returns ${subject} for the ${context}.`,
    is: `Checks whether the input is a ${subject} for the ${context}.`,
    has: `Returns whether ${subject} is present for the ${context}.`,
    should: `Determines whether ${subject} should be used in the ${context}.`,
    can: `Checks whether ${subject} is available in the ${context}.`,
    present: `Builds presentation data for ${subject} in the ${context}.`,
    select: `Selects ${subject} from the supplied options for the ${context}.`,
    match: `Matches ${subject} against the supplied values for the ${context}.`,
    show: `Shows ${subject} in the ${context}.`,
    handle: `Handles ${subject} for the ${context}.`,
  };
  return descriptions[verb];
}
const entries = [];
for (const file of paths) {
  const sourcePath = relative(file);
  const route = sourcePath.startsWith('app/');
  const ui = /^src\/(components|design-system|features)\//.test(sourcePath);
  const componentScope = /^src\/(components|design-system|features|contexts|navigation)\//.test(sourcePath);
  const sharedUtility = sourcePath.startsWith('src/utils/');
  const source = program.getSourceFile(file);
  if (!source?.symbol) continue;
  const exports = checker.getExportsOfModule(source.symbol);
  const namedExportTargets = new Set(exports.filter((item) => item.getName() !== 'default').map((item) => {
    const target = item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item;
    return target.getName();
  }));
  for (const exported of exports) {
    const exportName = exported.getName();
    if (exportName === '__esModule') continue;
    let symbol = exported;
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const decl = symbol.valueDeclaration ?? symbol.declarations?.find((item) => !ts.isImportSpecifier(item));
    if (!decl) continue;
    if (!route && exportName === 'default' && symbol.getName() !== 'default' && namedExportTargets.has(symbol.getName())) continue;
    const isLocalDefinition = decl.getSourceFile() === source;
    if (!route && !isLocalDefinition) continue;
    const name = exportName === 'default' ? (symbol.getName() === 'default' ? path.basename(file, path.extname(file)) : symbol.getName()) : exportName;
    const type = checker.getTypeOfSymbolAtLocation(symbol, decl);
    const calls = checker.getSignaturesOfType(type, ts.SignatureKind.Call);
    const hook = /^use[A-Z]/.test(name) && calls.length > 0;
    const component = componentScope && /\.tsx$/.test(file) && /^[A-Z]/.test(name) && calls.length > 0;
    const isRoute = route && exportName === 'default';
    const isUtility = (sharedUtility || ui) && calls.length > 0 && !hook && !component;
    if (!hook && !component && !isRoute && !isUtility) continue;
    const kind = isRoute ? 'screen' : hook ? 'hook' : component ? 'component' : 'utility';
    const category = isRoute ? categories[3] : hook ? categories[4] : isUtility ? categories[5] : sourcePath.startsWith('src/design-system/') || sourcePath.startsWith('src/components/core/') ? categories[0] : sourcePath.startsWith('src/components/') || sourcePath.startsWith('src/contexts/') || sourcePath.startsWith('src/navigation/') ? categories[1] : categories[2];
    const firstParam = calls[0]?.parameters[0];
    const paramDecl = firstParam?.valueDeclaration ?? firstParam?.declarations?.[0] ?? decl;
    const props = firstParam && (component || isRoute) ? checker.getTypeOfSymbolAtLocation(firstParam, paramDecl) : undefined;
    const id = `${sourcePath}#${exportName}`;
    const documentation = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
    const metadataPurpose = metadata.get(id)?.purpose;
    const curatedPurpose = purposes[name];
    const purpose = documentation || metadataPurpose || curatedPurpose || inferPurpose(name, kind, sourcePath);
    const purposeSource = documentation ? 'source' : metadataPurpose ? 'metadata' : curatedPurpose ? 'curated' : 'inferred';
    const resolvedType = signature(type, decl);
    const propsApi = props ? [checker.typeToString(props, paramDecl, format), checker.getPropertiesOfType(props).map((prop) => {
      const at = prop.valueDeclaration ?? prop.declarations?.[0] ?? paramDecl;
      return `${prop.name}${prop.flags & ts.SymbolFlags.Optional ? '?' : ''}: ${checker.typeToString(checker.getTypeOfSymbolAtLocation(prop, at), at, format)};`;
    }).join('\n'), definitions(props, decl, resolvedType)].filter(Boolean).join('\n\n') : definitions(type, decl, resolvedType);
    entries.push({ id, name, exportName, kind, category, sourcePath, purpose, purposeSource, apiSignature: resolvedType, propsApi, variants: props ? literalVariants(props, paramDecl) : [], usageExample: metadata.get(id)?.usageExample ?? examples[name] ?? '' });
  }
}
const entryIds = new Set(entries.map((entry) => entry.id));
const staleMetadata = [...metadata.keys()].filter((id) => !entryIds.has(id));
if (staleMetadata.length) throw new Error(`Metadata refers to missing catalog entries: ${staleMetadata.join(', ')}`);
entries.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name) || a.sourcePath.localeCompare(b.sourcePath));
const json = JSON.stringify(entries).replace(/</g, '\\u003c');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Component catalog</title><style>
:root{font-family:system-ui,sans-serif;color:#1a2824;background:#f5f6f2}body{max-width:1100px;margin:auto;padding:2rem}h1{margin-bottom:.25rem}p{line-height:1.5}header{position:sticky;top:0;background:#f5f6f2;padding:.5rem 0;z-index:1}input,select{font:inherit;padding:.65rem;border:1px solid #a8b5ad;border-radius:6px}input{width:min(30rem,65%)}article{background:white;border:1px solid #d7dfd9;border-radius:8px;padding:1rem 1.25rem;margin:1rem 0}h2{margin:0;font-size:1.25rem}small{color:#53645a}pre{overflow:auto;background:#eef2ee;padding:.75rem;border-radius:5px;white-space:pre-wrap;overflow-wrap:anywhere}a{color:#145a43}details{margin-top:.5rem}summary{cursor:pointer;font-weight:600}label{margin-right:.5rem}</style></head><body>
<h1>Component catalog</h1><p>Exported building blocks. <a href="README.md">How to use this catalog</a></p><header><label for="q">Search</label><input id="q" type="search" placeholder="Name, prop, purpose or source"><label for="category">Category</label><select id="category"><option value="">All categories</option>${categories.map((v) => `<option>${v}</option>`).join('')}</select><p id="count" aria-live="polite"></p></header><main id="entries"></main>
<script type="application/json" id="data">${json}</script><script>
const entries=JSON.parse(document.getElementById('data').textContent);const main=document.getElementById('entries');const search=document.getElementById('q');const category=document.getElementById('category');const escapeHtml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function section(title,value){return value?'<details><summary>'+title+'</summary><pre>'+escapeHtml(value)+'</pre></details>':''}
function purposeNote(source){return source==='inferred'?'Inferred from the exported name and source folder. Verify exact behavior in source.':source==='metadata'?'Reviewed against the implementation.':source==='curated'?'Curated usage note.':'From source documentation.'}
function render(){const query=search.value.toLowerCase().trim();const visible=entries.filter(e=>(!category.value||e.category===category.value)&&(!query||JSON.stringify(e).toLowerCase().includes(query)));const page=visible.slice(0,100);document.getElementById('count').textContent=visible.length>100?'Showing 100 of '+visible.length+' matching entries':'Showing '+visible.length+' of '+entries.length+' entries';main.innerHTML=page.map(e=>'<article id="'+escapeHtml(e.id)+'"><h2>'+escapeHtml(e.name)+'</h2><small>'+escapeHtml(e.category)+' · '+escapeHtml(e.kind)+' · '+escapeHtml(e.exportName==='default'?'default export':'export '+e.exportName)+' · <a href="../../'+encodeURI(e.sourcePath)+'">'+escapeHtml(e.sourcePath)+'</a></small><p>'+escapeHtml(e.purpose)+'</p><small>'+escapeHtml(purposeNote(e.purposeSource))+'</small>'+(e.apiSignature.includes('any')||e.propsApi.includes('any')?'<small>Nested API types include any from source or dependency definitions.</small>':'')+section('Exported API',e.apiSignature)+section('Props and referenced local types',e.propsApi)+section('Literal prop variants',e.variants.join('\\n'))+section('Usage example',e.usageExample)+'</article>').join('')};search.addEventListener('input',render);category.addEventListener('change',render);render();</script></body></html>\n`;
fs.mkdirSync('docs/components', { recursive: true });
fs.writeFileSync('docs/components/catalog.html', html);
const counts = Object.fromEntries(categories.map((category) => [category, entries.filter((entry) => entry.category === category).length]));
const purposeSources = Object.fromEntries(['source', 'metadata', 'curated', 'inferred'].map((source) => [source, entries.filter((entry) => entry.purposeSource === source).length]));
console.log(JSON.stringify({ total: entries.length, counts, purposeSources, apiSignaturesWithAny: entries.filter((entry) => /\bany\b/.test(entry.apiSignature)).map((entry) => entry.id), propTypesContainingAny: entries.filter((entry) => /\bany\b/.test(entry.propsApi)).length }, null, 2));
