import { invoke } from '@tauri-apps/api/core';
import { OperationSummary } from '../../types';

export interface SessionOperationService {
  getSessionOperations(): Promise<OperationSummary[]>;
  getSessionOperation(operationId: string): Promise<OperationSummary | null>;
  clearSessionOperations(): Promise<void>;
  recordBrowserSessionSummary(summary: OperationSummary): void;
}

export class TauriSessionOperationService implements SessionOperationService {
  private invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    return invoke<T>(cmd, args);
  }

  async getSessionOperations(): Promise<OperationSummary[]> {
    return this.invoke<OperationSummary[]>('get_session_operations');
  }

  async getSessionOperation(operationId: string): Promise<OperationSummary | null> {
    return this.invoke<OperationSummary | null>('get_session_operation', { operationId });
  }

  async clearSessionOperations(): Promise<void> {
    return this.invoke<void>('clear_session_operations');
  }

  recordBrowserSessionSummary(_summary: OperationSummary): void {
    // In Tauri, recorded automatically in Rust backend
  }
}

export class MockSessionOperationService implements SessionOperationService {
  private summaries: OperationSummary[] = [];

  async getSessionOperations(): Promise<OperationSummary[]> {
    return [...this.summaries];
  }

  async getSessionOperation(operationId: string): Promise<OperationSummary | null> {
    return this.summaries.find((s) => s.operation_id === operationId) || null;
  }

  async clearSessionOperations(): Promise<void> {
    this.summaries = [];
  }

  recordBrowserSessionSummary(summary: OperationSummary): void {
    this.summaries.unshift(summary);
  }
}
