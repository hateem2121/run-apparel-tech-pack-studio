import {
  endMarkedContent,
  type PDFArray,
  type PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';

type GroupRole = 'Sect' | 'Table' | 'TR' | 'TH' | 'TD' | 'Figure' | 'Caption' | 'P' | 'L' | 'LI' | 'Lbl' | 'LBody';
type TagAttributes = {
  Alt?: string;
  scope?: 'Column' | 'Row';
  summary?: string;
  id?: string;
  headers?: string[];
};
type TextRole = 'H1' | 'H2' | 'H3' | 'P' | 'Artifact';
type ElementRole = GroupRole | Exclude<TextRole, 'Artifact'> | 'Document' | 'Span';
type TextPart = { write: () => void; actualText?: string; language?: string };
/** PDF/UA-1 7.8 and Matterhorn 18-002: running headers and footers are pagination artifacts of their kind. */
export type PdfArtifactKind = 'header' | 'footer' | 'watermark';

export interface PdfStructureElement {
  role: ElementRole;
  ref: PDFRef;
  items: PDFArray;
}

const active = new WeakMap<PDFDocument, PdfStructure>();

export function beginPdfStructure(document: PDFDocument) {
  const tags = new PdfStructure(document);
  active.set(document, tags);
  return tags;
}

function startContent(page: PDFPage, role: string, props?: PDFDict) {
  page.pushOperators(
    props
      ? PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of(role), props.toString()])
      : PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of(role)]),
  );
}

export function markPdfDecoration(page: PDFPage, write: () => void, kind?: PdfArtifactKind) {
  const tags = active.get(page.doc);
  if (tags) tags.text(page, 'Artifact', undefined, [{ write }], kind);
  else write();
}

export function markPdfText(
  page: PDFPage,
  role: TextRole | undefined,
  parent: PdfStructureElement | undefined,
  parts: TextPart[],
  artifactKind?: PdfArtifactKind,
) {
  const tags = active.get(page.doc);
  if (tags) {
    tags.text(page, role, parent, parts, artifactKind);
    return;
  }
  for (const { actualText, write } of parts) {
    if (!actualText) {
      write();
      continue;
    }
    startContent(page, 'Span', page.doc.context.obj({ ActualText: PDFHexString.fromText(actualText) }));
    try {
      write();
    } finally {
      page.pushOperators(endMarkedContent());
    }
  }
}

class PdfStructure {
  private readonly context;
  private readonly root;
  private readonly rootRef;
  private readonly documentTag;
  private readonly parents = new Map<PDFPage, { key: number; references: PDFArray }>();
  private readonly groups: PdfStructureElement[] = [];
  private readonly ids = new Map<string, PDFRef>();
  private insideFigure = false;

  constructor(private readonly document: PDFDocument) {
    this.context = document.context;
    this.root = this.context.obj({ Type: 'StructTreeRoot' });
    this.rootRef = this.context.register(this.root);
    this.documentTag = this.createElement('Document', this.rootRef);
    this.root.set(PDFName.of('K'), this.documentTag.ref);
  }

  private createElement(
    role: ElementRole,
    parent: PDFRef,
    extra?: TagAttributes & { language?: string },
  ): PdfStructureElement {
    const items = this.context.obj([]);
    const dict = this.context.obj({ Type: 'StructElem', S: role, P: parent, K: items });
    if (extra?.Alt) dict.set(PDFName.of('Alt'), PDFHexString.fromText(extra.Alt));
    if (extra?.language) dict.set(PDFName.of('Lang'), PDFHexString.fromText(extra.language));
    if (extra?.scope || extra?.summary || extra?.headers?.length) {
      dict.set(
        PDFName.of('A'),
        this.context.obj({
          O: 'Table',
          ...(extra.scope ? { Scope: extra.scope } : {}),
          ...(extra.summary ? { Summary: PDFHexString.fromText(extra.summary) } : {}),
          ...(extra.headers?.length ? { Headers: extra.headers.map((id) => PDFHexString.fromText(id)) } : {}),
        }),
      );
    }
    const ref = this.context.register(dict);
    if (extra?.id) {
      dict.set(PDFName.of('ID'), PDFHexString.fromText(extra.id));
      this.ids.set(extra.id, ref);
    }
    return { role, ref, items };
  }

  group(role: GroupRole, extra?: TagAttributes) {
    const parent = this.groups.at(-1) ?? this.documentTag;
    const element = this.createElement(role, parent.ref, extra);
    parent.items.push(element.ref);
    return element;
  }

  /** A tag under a given parent, for structures such as lists that continue across pages. */
  child(parent: PdfStructureElement, role: GroupRole, extra?: TagAttributes) {
    const element = this.createElement(role, parent.ref, extra);
    parent.items.push(element.ref);
    return element;
  }

  enter(role: GroupRole, extra?: TagAttributes) {
    const element = this.group(role, extra);
    this.groups.push(element);
    return element;
  }

  leave() {
    this.groups.pop();
  }

  private mark(page: PDFPage, element: PdfStructureElement, actualText?: string) {
    let parent = this.parents.get(page);
    if (!parent) {
      parent = { key: this.parents.size, references: this.context.obj([]) };
      this.parents.set(page, parent);
      page.node.set(PDFName.of('StructParents'), PDFNumber.of(parent.key));
      page.node.set(PDFName.of('Tabs'), PDFName.of('S'));
    }
    const id = parent.references.size();
    parent.references.push(element.ref);
    element.items.push(this.context.obj({ Type: 'MCR', Pg: page.ref, MCID: id }));
    startContent(
      page,
      element.role,
      this.context.obj({
        MCID: id,
        ...(actualText ? { ActualText: PDFHexString.fromText(actualText) } : {}),
      }),
    );
  }

  text(
    page: PDFPage,
    role: TextRole | undefined,
    specifiedParent: PdfStructureElement | undefined,
    parts: TextPart[],
    artifactKind?: PdfArtifactKind,
  ) {
    if (this.insideFigure) {
      for (const part of parts) {
        part.write();
      }
      return;
    }
    if (role === 'Artifact') {
      const subtype =
        artifactKind === 'header'
          ? 'Header'
          : artifactKind === 'footer'
            ? 'Footer'
            : artifactKind === 'watermark'
              ? 'Watermark'
              : undefined;
      startContent(page, 'Artifact', subtype ? this.context.obj({ Type: 'Pagination', Subtype: subtype }) : undefined);
      try {
        for (const part of parts) {
          part.write();
        }
      } finally {
        page.pushOperators(endMarkedContent());
      }
      return;
    }
    const parent = specifiedParent ?? this.groups.at(-1) ?? this.documentTag;
    const useParent =
      parent.role === 'TD' ||
      parent.role === 'TH' ||
      parent.role === 'Caption' ||
      parent.role === 'P' ||
      parent.role === 'Lbl' ||
      parent.role === 'LBody';
    const element = useParent ? parent : this.createElement(role ?? 'P', parent.ref);
    if (!useParent) parent.items.push(element.ref);
    for (const { language, actualText, write } of parts) {
      const target = language ? this.createElement('Span', element.ref, { language }) : element;
      if (target !== element) element.items.push(target.ref);
      this.mark(page, target, actualText);
      try {
        write();
      } finally {
        page.pushOperators(endMarkedContent());
      }
    }
  }

  startFigure(page: PDFPage, description: string) {
    this.mark(page, this.group('Figure', { Alt: description }));
    this.insideFigure = true;
  }

  endFigure(page: PDFPage) {
    this.insideFigure = false;
    page.pushOperators(endMarkedContent());
  }

  private addMetadata() {
    const title = (this.document.getTitle() || 'RUN APPAREL Tech Pack Studio').replace(
      /[&<>]/g,
      (value) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[value] ?? value,
    );
    const xml = `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>
   <dc:format>application/pdf</dc:format>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
    const stream = this.context.stream(new TextEncoder().encode(xml), { Type: 'Metadata', Subtype: 'XML' });
    this.document.catalog.set(PDFName.of('Metadata'), this.context.register(stream));
  }

  finish(language = 'en') {
    const numbers = this.context.obj([]);
    for (const entry of this.parents.values()) {
      numbers.push(PDFNumber.of(entry.key));
      numbers.push(entry.references);
    }
    this.root.set(PDFName.of('ParentTree'), this.context.register(this.context.obj({ Nums: numbers })));
    this.root.set(PDFName.of('ParentTreeNextKey'), PDFNumber.of(this.parents.size));
    if (this.ids.size) {
      const names = this.context.obj([]);
      for (const [id, ref] of [...this.ids].sort(([left], [right]) => (left < right ? -1 : Number(left > right)))) {
        names.push(PDFHexString.fromText(id));
        names.push(ref);
      }
      this.root.set(PDFName.of('IDTree'), this.context.register(this.context.obj({ Names: names })));
    }
    this.document.catalog.set(PDFName.of('StructTreeRoot'), this.rootRef);
    this.document.catalog.set(PDFName.of('MarkInfo'), this.context.obj({ Marked: true }));
    this.document.catalog.set(PDFName.of('Lang'), PDFHexString.fromText(language));
    this.document.catalog.set(PDFName.of('ViewerPreferences'), this.context.obj({ DisplayDocTitle: true }));
    this.addMetadata();
  }
}
