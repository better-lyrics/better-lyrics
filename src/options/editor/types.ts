export interface ModalOptions {
  title: string;
  message: string | Node | Node[];
  inputPlaceholder?: string;
  inputValue?: string;
  confirmText?: string;
  cancelText?: string;
  confirmDanger?: boolean;
  showInput?: boolean;
}
