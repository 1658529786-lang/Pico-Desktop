// Windows does not forward POSIX signals to a detached worker. Request the
// service's existing orderly shutdown path over a private parent/child channel.
if (process.send) {
  let sent = false;
  function stop() {
    if (sent) return;
    sent = true;
    if (process.listenerCount('SIGTERM')) process.emit('SIGTERM');
    else process.once('beforeExit', () => {});
    process.channel?.unref();
  }
  process.on('message', value => { if (value === 'stop') stop(); });
  process.once('disconnect',stop);
  process.channel?.unref();
}
