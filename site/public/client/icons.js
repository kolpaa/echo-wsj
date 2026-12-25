const paths = {
  phone: 'M6 3H4a2 2 0 0 0-2 2c1 9 8 16 17 17a2 2 0 0 0 2-2v-3a2 2 0 0 0-1.6-2l-3.1-.7a2 2 0 0 0-2 .6l-1.2 1.3a16 16 0 0 1-5.3-5.3L9 9.6a2 2 0 0 0 .6-2L9 4.5A2 2 0 0 0 7 3Z',
  hang:'M3.3 17.5 1.8 15a2.1 2.1 0 0 1 .5-2.7C7.2 8 16.8 8 21.7 12.3a2.1 2.1 0 0 1 .5 2.7l-1.5 2.5a1 1 0 0 1-1.3.4l-3.3-1.5a1 1 0 0 1-.6-.9v-2.1a14 14 0 0 0-7 0v2.1a1 1 0 0 1-.6.9l-3.3 1.5a1 1 0 0 1-1.3-.4Z',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  link:'M10 13.5a5 5 0 0 0 7.3 0l3.2-3.2a5 5 0 0 0-7-7L11.8 5m2.2 5.5a5 5 0 0 0-7.3 0l-3.2 3.2a5 5 0 0 0 7 7l1.7-1.7',
  sliders:'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm6 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  mic:'M9 5a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6',
  off:'M9 5a3 3 0 0 1 6 0v5M9 9v2a3 3 0 0 0 4.5 2.6M5 10v1a7 7 0 0 0 11.6 5.3M19 10v1q0 1.3-.5 2.5M12 18v4m-3 0h6M2 2l20 20',
  headphones:'M3 15v-3a9 9 0 0 1 18 0v3M3 15a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM16 15a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2Z',
  down:'M6 9l6 6 6-6',x:'M5 5l14 14M5 19 19 5',copy:'M8 8h13v13H8zM15 5V3H3v12h2',
  volume:'M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  screen:'M9 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5m-3 4V8m-4 4 4-4 4 4',
  stop:'M5 5h14v14H5Z',bars:'M4 19v-3m5 3v-7m5 7V8m5 11V4',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  wave:'M2 10v4m5-8v12m5-16v20m5-16v12m5-8v4',check:'M4 12l5 5L20 6',
}
export function icon(element, name) {
  element.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
}
document.querySelectorAll('[data-icon]').forEach(i => icon(i,i.dataset.icon))
