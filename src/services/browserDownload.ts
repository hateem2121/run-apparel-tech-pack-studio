export function decodeBase64(value: string) {
  const characters = window.atob(value);
  const bytes = new Uint8Array(characters.length);
  for (let index = 0; index < characters.length; index++) {
    bytes[index] = characters.charCodeAt(index);
  }
  return bytes;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Keep the file available until the browser has started the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }
}

export function downloadBase64File(value: string, mimeType: string, fileName: string) {
  downloadBlob(new Blob([decodeBase64(value)], { type: mimeType }), fileName);
}
