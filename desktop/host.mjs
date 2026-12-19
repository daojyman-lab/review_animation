// The desktop host owns the write end of this pipe. EOF also covers an unexpected exit.
process.stdin.on('end', () => {
  if (!process.emit('SIGTERM')) process.exit(0);
  setTimeout(() => process.exit(0), 5000).unref();
});
process.stdin.resume();
await import('./server.js');
