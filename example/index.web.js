import { AppRegistry } from 'react-native';
import app from './app.json';
import App from './src/App';

AppRegistry.registerComponent(app.name, () => App);
AppRegistry.runApplication(app.name, {
  rootTag: document.getElementById('root'),
});
