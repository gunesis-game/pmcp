export type Id = string;
export type ContentId = string;
export interface Content { readonly Id: ContentId; readonly content: string }
export interface Rule { readonly Id: Id; readonly rule_content_Id: ContentId; readonly rule_schema_content_Id: ContentId }
export interface Context { readonly Id: Id; readonly content_Id: ContentId; readonly rules: readonly Id[] }
export interface Frame { readonly Id: Id; readonly content_Id: ContentId; readonly contexts: readonly Id[]; readonly rules: readonly Id[] }
export interface Document { readonly Id: Id; readonly frames: readonly Id[] }
