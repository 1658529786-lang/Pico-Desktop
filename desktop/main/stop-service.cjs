// Windows does not forward POSIX signals to a detached worker. Request the
// service's existing orderly shutdown path over a private parent/child channel.
if (process.send) {
  let sent = false;
  function stop() {
    if (sent) return;
    sent = true;
    // A stop may arrive while the ESM service is still being imported.
    // Let the service close its listener and finish any outstanding request.
    let attempts = 0;
    function requestShutdown() {
      if (process.listenerCount('SIGTERM')) process.emit('SIGTERM');
      else if (++attempts < 100) setTimeout(requestShutdown, 100).unref();
    }
    requestShutdown();
    process.channel?.unref();
  }
  process.on('message', value => { if (value === 'stop') stop(); });
  process.once('disconnect',stop);
  process.channel?.unref();
}
