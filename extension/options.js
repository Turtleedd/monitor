const box = document.getElementById('hosts'), msg = document.getElementById('msg');
chrome.storage.sync.get('hosts').then(({ hosts }) => {
  box.value = (Array.isArray(hosts) ? hosts : ['turtleedd.github.io', 'localhost', '127.0.0.1']).join('\n');
});
document.getElementById('save').onclick = async () => {
  const hosts = box.value.split(/\s+/).map(h => h.trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/[\/:].*$/, '')).filter(h => /^[a-z0-9.-]+$/.test(h));
  await chrome.storage.sync.set({ hosts });
  box.value = hosts.join('\n');
  msg.textContent = 'Saved';
  setTimeout(() => msg.textContent = '', 2000);
};
