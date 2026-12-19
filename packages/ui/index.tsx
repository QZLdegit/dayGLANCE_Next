import React,{Component,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './App';
import {Store} from '../database/store.ts';
import {port} from './platform';
import './style.css';
class Boundary extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?<main><h1>本地数据暂时无法读取</h1><p>请检查设备存储空间和应用版本，再重新打开。</p><button onClick={()=>location.reload()}>重试</button></main>:this.props.children;}
}
function Client(){const [store]=React.useState(()=>new Store(port));return <App store={store}/>;}
createRoot(document.getElementById('root')!).render(<Boundary><Client/></Boundary>);
