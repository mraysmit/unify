import {
  AppstoreOutlined as AppstoreIcon, ArrowDownOutlined as ArrowDownIcon, ArrowUpOutlined as ArrowUpIcon, BookOutlined as BookIcon,
  CheckCircleOutlined as CheckCircleIcon, CheckOutlined as CheckIcon, CloseOutlined as CloseIcon, CodeOutlined as CodeIcon,
  ColumnWidthOutlined as ColumnWidthIcon, CopyOutlined as CopyIcon, DatabaseOutlined as DatabaseIcon,
  DeleteOutlined as DeleteIcon, DownOutlined as DownIcon, DownloadOutlined as DownloadIcon, EditOutlined as EditIcon, ExportOutlined as ExportIcon,
  EyeOutlined as EyeIcon, FileTextOutlined as FileTextIcon, FolderOutlined as FolderIcon,
  FullscreenExitOutlined as FullscreenExitIcon, FullscreenOutlined as FullscreenIcon, HistoryOutlined as HistoryIcon,
  InfoCircleOutlined as InfoCircleIcon, LinkOutlined as LinkIcon, MenuOutlined as MenuIcon, MergeCellsOutlined as MergeCellsIcon,
  PartitionOutlined as PartitionIcon, PlayCircleOutlined as PlayCircleIcon, PlusOutlined as PlusIcon,
  QuestionCircleOutlined as QuestionCircleIcon, ReadOutlined as ReadIcon, ReloadOutlined as ReloadIcon,
  RightOutlined as RightIcon, SafetyCertificateOutlined as SafetyCertificateIcon, SaveOutlined as SaveIcon,
  SearchOutlined as SearchIcon, SendOutlined as SendIcon, SlidersOutlined as SlidersIcon, StopOutlined as StopIcon,
  SwapOutlined as SwapIcon, TableOutlined as TableIcon, UploadOutlined as UploadIcon, WarningOutlined as WarningIcon,
} from '@ant-design/icons'

/** Icons sit beside a visible label or inside a control that has its own name, so assistive technology skips them. */
function decorative(Icon: typeof SaveIcon) {
  return function Decorative() { return <Icon aria-hidden="true" aria-label={undefined} role={undefined} /> }
}

export const AppstoreOutlined = decorative(AppstoreIcon)
export const ArrowDownOutlined = decorative(ArrowDownIcon)
export const ArrowUpOutlined = decorative(ArrowUpIcon)
export const BookOutlined = decorative(BookIcon)
export const CheckCircleOutlined = decorative(CheckCircleIcon)
export const CheckOutlined = decorative(CheckIcon)
export const CloseOutlined = decorative(CloseIcon)
export const CodeOutlined = decorative(CodeIcon)
export const ColumnWidthOutlined = decorative(ColumnWidthIcon)
export const CopyOutlined = decorative(CopyIcon)
export const DatabaseOutlined = decorative(DatabaseIcon)
export const DeleteOutlined = decorative(DeleteIcon)
export const DownOutlined = decorative(DownIcon)
export const DownloadOutlined = decorative(DownloadIcon)
export const EditOutlined = decorative(EditIcon)
export const ExportOutlined = decorative(ExportIcon)
export const EyeOutlined = decorative(EyeIcon)
export const FileTextOutlined = decorative(FileTextIcon)
export const FolderOutlined = decorative(FolderIcon)
export const FullscreenExitOutlined = decorative(FullscreenExitIcon)
export const FullscreenOutlined = decorative(FullscreenIcon)
export const HistoryOutlined = decorative(HistoryIcon)
export const InfoCircleOutlined = decorative(InfoCircleIcon)
export const LinkOutlined = decorative(LinkIcon)
export const MenuOutlined = decorative(MenuIcon)
export const MergeCellsOutlined = decorative(MergeCellsIcon)
export const PartitionOutlined = decorative(PartitionIcon)
export const PlayCircleOutlined = decorative(PlayCircleIcon)
export const PlusOutlined = decorative(PlusIcon)
export const QuestionCircleOutlined = decorative(QuestionCircleIcon)
export const ReadOutlined = decorative(ReadIcon)
export const ReloadOutlined = decorative(ReloadIcon)
export const RightOutlined = decorative(RightIcon)
export const SafetyCertificateOutlined = decorative(SafetyCertificateIcon)
export const SaveOutlined = decorative(SaveIcon)
export const SearchOutlined = decorative(SearchIcon)
export const SendOutlined = decorative(SendIcon)
export const SlidersOutlined = decorative(SlidersIcon)
export const StopOutlined = decorative(StopIcon)
export const SwapOutlined = decorative(SwapIcon)
export const TableOutlined = decorative(TableIcon)
export const UploadOutlined = decorative(UploadIcon)
export const WarningOutlined = decorative(WarningIcon)
