const { inventoryReport } = require('./evaluate.cjs');

const report = inventoryReport();
console.log(
  `Routes: ${report.routes.length} total, ${report.unmappedRoutes.length} without mapped criteria`,
);
for (const route of report.unmappedRoutes) console.log(`  route  ${route}`);
console.log(
  `Controls: ${report.controls.length} total, ${report.unmappedControls.length} without mapped criteria`,
);
for (const control of report.unmappedControls) console.log(`  control  ${control}`);
if (report.errors.length) {
  console.error(report.errors.join('\n'));
  process.exitCode = 1;
}
