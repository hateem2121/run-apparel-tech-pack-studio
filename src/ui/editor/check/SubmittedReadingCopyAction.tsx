import { Download } from 'lucide-react';
import { useState } from 'react';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { downloadBlob } from '../../../services/browserDownload';
import { Button, type ButtonProps } from '../../components/Button';
import { CHECK_SEND } from '../../copy/terms';

export interface SubmittedReadingCopyActionProps {
  submissionId: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  label?: string;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

/** Downloads the locked HTML reading copy for a submitted round on a Paper & Ink Button. */
export function SubmittedReadingCopyAction({
  submissionId,
  variant = 'secondary',
  size = 'small',
  label = CHECK_SEND.readingCopy,
  onStatusMessage,
}: SubmittedReadingCopyActionProps) {
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const { html, fileName } = await techPackApiClient.fetchSubmittedReadingCopy(submissionId);
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName);
      onStatusMessage?.('success', 'Downloaded the submitted reading copy.');
    } catch (error) {
      onStatusMessage?.(
        'error',
        error instanceof ApiRequestError
          ? error.message
          : 'We could not download the reading copy. Try again.',
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Button
      variant={variant}
      size={size}
      isDisabled={downloading}
      aria-busy={downloading}
      onPress={() => void download()}
    >
      <Download aria-hidden className="size-4 shrink-0" />
      {downloading ? 'Downloading…' : label}
    </Button>
  );
}
