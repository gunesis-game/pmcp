export async function boundedToken(signal, operation) {
  if (signal.aborted) throw Error('aborted');
  let listener;
  const abort = new Promise((_, reject) => {
    listener = () => reject(Error('aborted'));
    signal.addEventListener('abort', listener, {once:true});
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      if (signal.aborted) throw Error('aborted');
      return operation(signal);
    }), abort]);
  } finally { signal.removeEventListener('abort', listener); }
}
