import React from 'react';

export function LibrarySkeleton() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-7">
      {[1, 2, 3, 4].map(i => (
        <div
          key={i}
          className="bg-surface-container-low rounded-xl overflow-hidden border border-outline-variant/45 shadow-elevation-1 flex flex-col h-full animate-pulse"
        >
          <div className="w-full aspect-[16/10] sm:aspect-[16/9] min-h-[200px] sm:min-h-[224px] max-h-[272px] bg-surface-variant/40 border-b border-outline-variant/45" />
          <div className="p-4 sm:p-5 flex flex-col flex-grow justify-between bg-surface">
            <div className="space-y-2 mb-5">
              <div className="h-3 bg-surface-variant/40 rounded w-28" />
              <div className="h-6 bg-surface-variant/50 rounded w-2/3" />
            </div>
            <div className="flex items-center justify-between mt-auto pt-3 border-t border-outline-variant/40">
              <div className="h-4 bg-surface-variant/40 rounded w-24" />
              <div className="h-4 bg-surface-variant/30 rounded w-28" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
