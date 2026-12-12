const root = document.getElementById('application');
if (root === null) {
  throw new Error('the page has no #application element');
}
root.textContent = 'lantern';
