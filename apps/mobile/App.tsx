import { StatusBar } from 'react-native'
import { Provider } from 'react-redux'
import { store } from './src/app/store'
import { RootNavigator } from './src/navigation/RootNavigator'

const App = () => (
  <Provider store={store}>
    <StatusBar barStyle="dark-content" />
    <RootNavigator />
  </Provider>
)

export default App
