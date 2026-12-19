import React from 'react';
const paths:Record<string, React.ReactNode>={
 today:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h4"/></>,
 inbox:<><path d="m3 14 4-9h10l4 9v5H3z"/><path d="M3 14h5l2 3h4l2-3h5"/></>,
 courses:<><path d="M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1zM12 6v14"/></>,
 history:<><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2"/></>,
 settings:<><path d="M4 7h5m4 0h7M4 17h9m4 0h3"/><circle cx="11" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></>,
 sync:<><path d="M4 10a8 8 0 0 1 14-5l2 2m0-5v5h-5M20 14a8 8 0 0 1-14 5l-2-2m0 5v-5h5"/></>,
 tasks:<><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 6-7"/></>,
 import:<><path d="M12 15V3m-4 4 4-4 4 4M4 14v6h16v-6"/></>,
 plus:<path d="M12 5v14M5 12h14"/>, prev:<path d="m14 6-6 6 6 6"/>,next:<path d="m10 6 6 6-6 6"/>,
 close:<path d="m6 6 12 12M18 6 6 18"/>, menu:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></>
};
export function Icon({name}:{name:string}) {return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>}
// Product mark: the same calendar glyph as the in-app brand and the generated
// Windows/Android icon (scripts/make_icons.py). Do not diverge the geometry.
export function BrandMark({size=20}:{size?:number}) {
 return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
  <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h4"/>
 </svg>;
}
