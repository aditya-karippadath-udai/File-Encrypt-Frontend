import { invoke } from '@tauri-apps/api/core';
import {
  BatchConflictPlan,
  ConflictAction,
  ConflictType,
  FileItem,
  OutputConflictStrategy,
  PlannedOutputItem,
} from '../../types';
import {
  BatchSummary,
  FileDialogOptions,
  FileMetadata,
  FileService,
  FileValidationResult,
  OutputConflictResult,
  TempFileResult,
} from './fileService';
import { startupDiagnostics } from '../../utils/startupDiagnostics';

interface RustPlannedOutputItem {
  inputPath: string;
  inputFilename: string;
  plannedOutputPath: string;
  plannedOutputFilename: string;
  originalOutputPath: string;
  conflictType: 'none' | 'existing_file' | 'internal_collision' | 'same_as_input' | 'invalid_directory';
  isConflict: boolean;
  isSkipped: boolean;
  autoRenamed: boolean;
  message?: string | null;
}

interface RustBatchConflictPlan {
  totalFiles: number;
  conflictCount: number;
  existingFileConflicts: number;
  internalCollisions: number;
  hasConflicts: boolean;
  strategy: OutputConflictStrategy;
  items: RustPlannedOutputItem[];
}

export class TauriFileService implements FileService {
  private async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    try {
      return await invoke<T>(cmd, args);
    } catch (err: unknown) {
      startupDiagnostics.recordCommandFailure(cmd, err);
      throw err;
    }
  }

  async selectFiles(options?: FileDialogOptions): Promise<FileItem[]> {
    const metaList = await this.invoke<FileMetadata[]>('select_files', { options });
    if (!metaList || metaList.length === 0) {
      return [];
    }

    return metaList.map((meta) => ({
      id: `native-file-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      name: meta.name,
      size: meta.sizeBytes,
      type: meta.extension ? `file/${meta.extension}` : 'application/octet-stream',
      path: meta.path,
      lastModified: meta.modifiedAt ? new Date(meta.modifiedAt).getTime() : Date.now(),
      isEncrypted: meta.isEncrypted,
      validationStatus: 'ready',
    }));
  }

  async resolveDroppedPaths(paths: string[]): Promise<FileValidationResult[]> {
    return this.invoke<FileValidationResult[]>('resolve_dropped_paths', { paths });
  }

  async selectOutputDirectory(): Promise<string | null> {
    return this.invoke<string | null>('select_output_directory');
  }

  async getFileMetadata(path: string): Promise<FileMetadata> {
    return this.invoke<FileMetadata>('get_file_metadata', { path });
  }

  async getFilesMetadata(paths: string[]): Promise<FileValidationResult[]> {
    return this.invoke<FileValidationResult[]>('get_files_metadata', { paths });
  }

  async validateFile(path: string): Promise<FileValidationResult> {
    return this.invoke<FileValidationResult>('validate_file', { path });
  }

  async validateFiles(paths: string[]): Promise<FileValidationResult[]> {
    return this.invoke<FileValidationResult[]>('validate_files', { paths });
  }

  async getBatchSummary(paths: string[]): Promise<BatchSummary> {
    return this.invoke<BatchSummary>('get_batch_summary', { paths });
  }

  async validateOutputDirectory(path: string): Promise<boolean> {
    return this.invoke<boolean>('validate_output_directory', { path });
  }

  async generateOutputPath(
    inputPath: string,
    outputDir?: string,
    mode: 'encrypt' | 'decrypt' = 'encrypt',
    customSuffix?: string
  ): Promise<string> {
    return this.invoke<string>('generate_output_path', {
      inputPath,
      outputDir: outputDir || null,
      mode,
      customSuffix: customSuffix || null,
    });
  }

  async checkOutputConflict(
    inputPath: string,
    outputPath: string
  ): Promise<OutputConflictResult> {
    return this.invoke<OutputConflictResult>('check_output_conflict', {
      inputPath,
      outputPath,
    });
  }

  async planBatchOutputs(
    inputPaths: string[],
    outputDir?: string,
    mode: 'encrypt' | 'decrypt' = 'encrypt',
    customSuffix?: string,
    globalStrategy: OutputConflictStrategy = 'ask'
  ): Promise<BatchConflictPlan> {
    const raw = await this.invoke<RustBatchConflictPlan | BatchConflictPlan>('plan_batch_outputs', {
      inputPaths,
      outputDir: outputDir || null,
      mode,
      customSuffix: customSuffix || null,
      globalStrategy,
    });

    if ('has_conflicts' in raw && Array.isArray(raw.items)) {
      return raw;
    }

    const rustPlan = raw as RustBatchConflictPlan;
    const mapConflictType = (ct: RustPlannedOutputItem['conflictType']): ConflictType => {
      switch (ct) {
        case 'existing_file':
          return 'file_exists';
        case 'internal_collision':
          return 'internal_collision';
        case 'same_as_input':
          return 'same_as_input';
        case 'invalid_directory':
          return 'invalid_path';
        default:
          return 'none';
      }
    };

    const items: PlannedOutputItem[] = (rustPlan.items || []).map((item, idx) => {
      const conflictType = mapConflictType(item.conflictType);
      const chosenAction: ConflictAction = item.isSkipped
        ? 'skip'
        : item.autoRenamed
        ? 'rename'
        : rustPlan.strategy === 'overwrite' && conflictType !== 'same_as_input'
        ? 'overwrite'
        : 'rename';

      const originalName =
        item.originalOutputPath.split(/[/\\]/).pop() || item.plannedOutputFilename;

      return {
        job_id: `plan-${idx}`,
        input_path: item.inputPath,
        input_filename: item.inputFilename,
        proposed_output_path: item.originalOutputPath,
        proposed_output_name: originalName,
        conflict_type: conflictType,
        can_overwrite: conflictType !== 'same_as_input' && conflictType !== 'invalid_path',
        chosen_action: chosenAction,
        resolved_output_path: item.plannedOutputPath,
        resolved_output_name: item.plannedOutputFilename,
        conflict_message: item.message ?? undefined,
      };
    });

    const conflictingFiles = items.filter((i) => i.conflict_type !== 'none').length;
    const sameAsInput = items.filter((i) => i.conflict_type === 'same_as_input').length;

    return {
      global_strategy: rustPlan.strategy || globalStrategy,
      items,
      has_conflicts: Boolean(rustPlan.hasConflicts),
      has_fatal_errors: items.some((i) => i.conflict_type === 'invalid_path'),
      summary: {
        total_files: rustPlan.totalFiles ?? items.length,
        conflicting_files: conflictingFiles,
        safe_files: Math.max(0, items.length - conflictingFiles),
        same_as_input_files: sameAsInput,
      },
    };
  }

  async prepareTempOutput(targetPath: string): Promise<TempFileResult> {
    return this.invoke<TempFileResult>('prepare_temp_output', { targetPath });
  }

  async cleanupTempFile(tempPath: string): Promise<void> {
    return this.invoke<void>('cleanup_temp_file', { tempPath });
  }
}
