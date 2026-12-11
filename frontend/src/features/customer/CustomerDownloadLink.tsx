import type {ComponentProps} from 'react'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import './customerDownloadLink.css'

type Props = Omit<ComponentProps<typeof ProjectDownloadLink>, 'className'>

export default function CustomerDownloadLink(props: Props) {
  return <span className="customer-download">
    <ProjectDownloadLink {...props} className="button-accent customer-download-link"/>
  </span>
}
