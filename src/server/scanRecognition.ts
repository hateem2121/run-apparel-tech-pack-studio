import { execFile } from 'node:child_process';
import type { OcrRecognitionLine } from '../domain/importSchemas';

function runTool(file: string, args: string[], input?: Buffer, signal?: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    const process = execFile(
      file,
      args,
      {
        encoding: 'buffer',
        signal,
        timeout: 30_000,
        maxBuffer: 24 * 1024 * 1024,
        env: { ...globalThis.process.env, OMP_THREAD_LIMIT: '1' },
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    process.stdin?.on('error', () => {
      /* The child may close its input after reporting an error. */
    });
    process.stdin?.end(input);
  });
}

let toolAvailability: Promise<{ image: boolean; pdf: boolean }> | undefined;

export function getScanRecognitionAvailability() {
  toolAvailability ??= Promise.all([
    runTool('tesseract', ['--list-langs']).then(
      (text) => /^eng$/m.test(text.toString()),
      () => false,
    ),
    runTool('pdftoppm', ['-v']).then(
      () => true,
      () => false,
    ),
  ]).then(([image, pdf]) => ({ image, pdf: image && pdf }));
  return toolAvailability;
}

function parseRecognizedLines(tsv: string): OcrRecognitionLine[] {
  const lines = new Map<
    string,
    {
      words: string[];
      confidence: number;
      bounds: { x0: number; y0: number; x1: number; y1: number };
    }
  >();
  for (const row of tsv.split(/\r?\n/).slice(1)) {
    const [level, page, block, paragraph, line, , left, top, width, height, confidence, ...textCells] = row.split('\t');
    const text = textCells.join('\t').trim();
    const score = Number(confidence);
    const x0 = Number(left),
      y0 = Number(top),
      x1 = x0 + Number(width),
      y1 = y0 + Number(height);
    if (level !== '5' || !text || score < 0 || score > 100 || ![score, x0, y0, x1, y1].every(Number.isFinite)) continue;
    const key = [page, block, paragraph, line].join('.');
    const group = lines.get(key);
    if (!group) {
      lines.set(key, { words: [text], confidence: score, bounds: { x0, y0, x1, y1 } });
      continue;
    }
    group.words.push(text);
    group.confidence += score;
    group.bounds.x0 = Math.min(group.bounds.x0, x0);
    group.bounds.y0 = Math.min(group.bounds.y0, y0);
    group.bounds.x1 = Math.max(group.bounds.x1, x1);
    group.bounds.y1 = Math.max(group.bounds.y1, y1);
  }
  return Array.from(lines.values(), (line, lineIndex) => ({
    lineIndex,
    text: line.words.join(' '),
    confidencePct: Number((line.confidence / line.words.length).toFixed(1)),
    bbox: line.bounds,
  }));
}

export async function readPrintedText(
  input: Buffer,
  mimeType: string,
  page: number,
  signal?: AbortSignal,
): Promise<OcrRecognitionLine[]> {
  const isPdf = mimeType === 'application/pdf';
  if (!isPdf && !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
    throw new Error('Choose a PDF, PNG, JPEG, or WebP scan to read printed text.');
  }
  const available = await getScanRecognitionAvailability();
  if (!(isPdf ? available.pdf : available.image)) {
    throw new Error('Scan reading is unavailable on this installation. Paste or type the chart text instead.');
  }
  const inputForRecognition = isPdf
    ? await runTool(
        'pdftoppm',
        ['-f', String(page), '-l', String(page), '-singlefile', '-r', '180', '-scale-to', '2600', '-png', '-'],
        input,
        signal,
      )
    : input;
  const tsv = await runTool(
    'tesseract',
    ['stdin', 'stdout', '-l', 'eng', '--psm', '6', 'tsv'],
    inputForRecognition,
    signal,
  );
  return parseRecognizedLines(tsv.toString('utf8'));
}
