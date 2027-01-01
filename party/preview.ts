/**
 * What Discord, Messenger and others show when somebody shares a link: every page
 * is the same index.html, so the room and the full addresses are put in here.
 */
import { isValidRoomCode } from './utils';

/** The room in /ABCDEF or /join/ABCDEF. /create is a page, though it looks like a room. */
export function roomInPath(path: string): string | undefined {
  const code = /^\/(?:join\/)?([a-z0-9]{6})\/?$/i.exec(path)?.[1].toUpperCase();
  return code && code !== 'CREATE' && isValidRoomCode(code) ? code : undefined;
}

export function withPreview(request: Request, page: Response): Response {
  if (!page.headers.get('content-type')?.includes('text/html')) return page;
  const url = new URL(request.url);
  // Behind a proxy with HTTPS the room server itself is reached over HTTP
  if (request.headers.get('x-forwarded-proto') === 'https') url.protocol = 'https:';
  const room = roomInPath(url.pathname);

  return new HTMLRewriter()
    .on('meta[property="og:image"]', {
      element: (meta) => void meta.setAttribute('content', new URL(meta.getAttribute('content') ?? '', url).href),
    })
    .on('meta[property="og:title"]', {
      element: (meta) => void (room && meta.setAttribute('content', `Join room ${room} in 3D Settlers`)),
    })
    .transform(page);
}
