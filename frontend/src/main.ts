import manifests from 'virtual:lantern-profile';
import { startApplication } from './core/application';
import './styles/page.css';
import './styles/document.css';

const root = document.getElementById('application');
if (root === null) {
  throw new Error('the page has no #application element');
}
startApplication(root, manifests);
