// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
import "./ui/style.css";
import { mount } from "./ui/app";

const ed = mount(document.getElementById("app")!);
// (for the end-to-end tests and the browser console: the editor's state, read only by intent)
(window as unknown as { nwEditor: typeof ed }).nwEditor = ed;
