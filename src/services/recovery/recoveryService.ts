import { invoke } from '@tauri-apps/api/core';
import { StaleCleanupResult, StaleTempFile } from '../../types';
import { startupDiagnostics } from '../../utils/startupDiagnostics';

interface RustStaleTempFileInfo {
  path: string;
  filename: string;
  parentDir: string;
  sizeBytes: number;
  createdAt?: string | null;
}

interface RustStaleTempDetectionResult {
  totalFound: number;
  totalSizeBytes: number;
  files: RustStaleTempFileInfo[];
}

interface RustStaleTempCleanupResult {
  cleanedCount: number;
  failedCount: number;
  bytesFreed: number;
  cleanedFiles: string[];
  errors: string[];
}

export interface RecoveryService {
  detectStaleTempFiles(directories: string[], maxAgeSecs?: number): Promise<StaleTempFile[]>;
  cleanupStaleTempFiles(filePaths: string[]): Promise<StaleCleanupResult>;
}

export class TauriRecoveryService implements RecoveryService {
  private async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    try {
      return await invoke<T>(cmd, args);
    } catch (err: unknown) {
      startupDiagnostics.recordCommandFailure(cmd, err);
      throw err;
    }
  }

  async detectStaleTempFiles(directories: string[], maxAgeSecs?: number): Promise<StaleTempFile[]> {
    const result = await this.invoke<RustStaleTempDetectionResult | StaleTempFile[]>(
      'detect_stale_temp_files',
      {
        directories,
        maxAgeSecs: maxAgeSecs ?? 300,
      }
    );

    if (Array.isArray(result)) {
      return result;
    }

    const files = Array.isArray(result?.files) ? result.files : [];
    return files.map((file) => ({
      path: file.path,
      filename: file.filename,
      parent_directory: file.parentDir,
      size_bytes: typeof file.sizeBytes === 'number' ? file.sizeBytes : 0,
      created_at: file.createdAt ?? undefined,
      modified_at: file.createdAt ?? undefined,
      age_secs: 0,
    }));
  }

  async cleanupStaleTempFiles(filePaths: string[]): Promise<StaleCleanupResult> {
    const result = await this.invoke<RustStaleTempCleanupResult>('cleanup_stale_temp_files', {
      filePaths,
    });

    return {
      cleaned_count: result?.cleanedCount ?? 0,
      cleaned_bytes: result?.bytesFreed ?? 0,
      failed_paths: Array.isArray(result?.errors) ? result.errors : [],
    };
  }
}

export class MockRecoveryService implements RecoveryService {
  private mockStaleFiles: StaleTempFile[] = [];

  constructor() {
    // Empty by default for clean session
    this.mockStaleFiles = [];
  }

  async detectStaleTempFiles(_directories: string[], _maxAgeSecs?: number): Promise<StaleTempFile[]> {
    return [...this.mockStaleFiles];
  }

  async cleanupStaleTempFiles(filePaths: string[]): Promise<StaleCleanupResult> {
    const initialCount = this.mockStaleFiles.length;
    this.mockStaleFiles = this.mockStaleFiles.filter((f) => !filePaths.includes(f.path));
    const cleanedCount = initialCount - this.mockStaleFiles.length;

    return {
      cleaned_count: cleanedCount,
      cleaned_bytes: cleanedCount * 1024 * 1024,
      failed_paths: [],
    };
  }
}
