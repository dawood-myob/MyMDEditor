import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentMeta, Folder } from '../../../api/types';
import { buildTree } from '../../lib/tree';
import { MindMap } from '../MindMap';
import { pushRecent } from '../recentStore';

const folders: Folder[] = [{ id: 'f1', name: 'Product', parentId: null, createdAt: '2026-01-01T00:00:00Z' }];
const doc = (id: string, name: string, folderId: string | null): DocumentMeta => ({ id, name, folderId, size: 10, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', updatedByName: null });
const model = buildTree(folders, [doc('d1', 'Vision.md', 'f1'), doc('d2', 'Notes.md', null)]);

afterEach(cleanup);

describe('MindMap', () => {
  it('draws the company, folders and documents as accessible nodes', () => {
    render(<MindMap model={model} links={[]} rootLabel="Acme" onOpen={() => {}} />);
    expect(screen.getByRole('img', { name: /Acme/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Product/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Vision/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Notes/ })).toBeTruthy();
  });

  it('opens a document on click and on Enter', () => {
    const onOpen = vi.fn();
    render(<MindMap model={model} links={[]} rootLabel="Acme" onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /Notes/ }));
    expect(onOpen).toHaveBeenLastCalledWith('d2');
    fireEvent.keyDown(screen.getByRole('button', { name: /Vision/ }), { key: 'Enter' });
    expect(onOpen).toHaveBeenLastCalledWith('d1');
  });

  it('collapses and expands a folder instead of opening it', () => {
    const onOpen = vi.fn();
    render(<MindMap model={model} links={[]} rootLabel="Acme" onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /Product/ }));
    expect(screen.queryByRole('button', { name: /Vision/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Product/ }));
    expect(screen.getByRole('button', { name: /Vision/ })).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('turns the centre node into a browse button only when asked to', () => {
    const onBrowse = vi.fn();
    render(<MindMap model={model} links={[]} rootLabel="Acme" onOpen={() => {}} onBrowse={onBrowse} />);
    expect(screen.queryByRole('img', { name: /Acme/ })).toBeNull();
    const root = screen.getByRole('button', { name: 'Browse all files in Acme' });
    fireEvent.click(root);
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(onBrowse).toHaveBeenCalledTimes(2);
  });

  it('has zoom controls and a legend', () => {
    render(<MindMap model={model} links={[]} rootLabel="Acme" onOpen={() => {}} />);
    for (const n of ['Zoom in', 'Zoom out', 'Fit map to view']) fireEvent.click(screen.getByRole('button', { name: n }));
    expect(screen.getByRole('list', { name: 'Legend' })).toBeTruthy();
  });
});

describe('recent store', () => {
  it('keeps the most recent first without duplicates, per user', () => {
    localStorage.clear();
    pushRecent('u1', 'a');
    pushRecent('u1', 'b');
    pushRecent('u1', 'a');
    pushRecent('u2', 'z');
    expect(JSON.parse(localStorage.getItem('cortexa.recent.v1.u1')!)).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem('cortexa.recent.v1.u2')!)).toEqual(['z']);
  });

  it('caps the list at twelve', () => {
    localStorage.clear();
    for (let i = 0; i < 20; i++) pushRecent('u1', `d${i}`);
    const list = JSON.parse(localStorage.getItem('cortexa.recent.v1.u1')!) as string[];
    expect(list).toHaveLength(12);
    expect(list[0]).toBe('d19');
  });
});
