import type { TypeExpression } from "@blockml/bom";
import type { TypeDescription } from "@blockml/lsp";

export type { TypeDescription, TypeExpression };

/** com.machineblocks.vscode.type.CustomizerField */
export interface CustomizerField {
  name: string;
  typeFqn?: string;
  type?: TypeExpression;
  /** Literal value in authored JSON form. */
  value?: unknown;
  /** Raw expression when the effective value is not a literal. */
  expression?: string;
  summary?: string;
  documentation?: string;
  min?: number;
  max?: number;
  readOnly?: boolean;
}

/** com.machineblocks.vscode.type.CustomizerModel */
export interface CustomizerModel {
  blockFqn: string;
  fields: CustomizerField[];
  types: Record<string, TypeDescription>;
  typesAvailable: boolean;
}
