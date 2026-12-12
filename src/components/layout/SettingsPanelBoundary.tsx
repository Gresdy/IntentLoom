import { Component, type ReactNode } from "react";

export class SettingsPanelBoundary extends Component<
  { title: string; children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <div className="panel-empty" role="alert">
      <strong>{this.props.title}加载失败</strong>
      <p>{this.state.error.message}</p>
      <button type="button" className="chip" onClick={() => this.setState({ error: null })}>重新加载</button>
    </div>;
  }
}
