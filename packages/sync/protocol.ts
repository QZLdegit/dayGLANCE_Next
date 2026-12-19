import type {Entry} from '../core/model.ts';
export type Patch = Partial<Entry>;
export interface Operation {
  id:string; entity:string; device:string; base:number; parent:string|null; before:Entry|null;
  patch:Patch; resolve:string|null; clientTime:string;
}
export interface Conflict {
  id:string; entity:string; reason:string; fields?:string[]; open:boolean; rev:number; original:Entry|null;
  current:Entry; proposed:Entry; device:string; resolutionOf?:string;
}
export interface Revision { rev:number; data:Entry; created:string; updated:string }
export interface Change { seq:number; entity:string; event:Revision | {conflict:Conflict} }
export type Request = (path:string, body?:string) => Promise<unknown>;
