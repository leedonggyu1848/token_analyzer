import { Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Agents } from './pages/Agents'
import { Overview } from './pages/Overview'
import { SessionDetail } from './pages/SessionDetail'
import { Sessions } from './pages/Sessions'
import { Tools } from './pages/Tools'

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="sessions" element={<Sessions />} />
        <Route path="sessions/:id" element={<SessionDetail />} />
        <Route path="tools" element={<Tools />} />
        <Route path="agents" element={<Agents />} />
      </Route>
    </Routes>
  )
}
