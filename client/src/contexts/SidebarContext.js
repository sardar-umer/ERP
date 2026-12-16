import React, { createContext, useContext, useState, useEffect } from 'react';

const SidebarContext = createContext();

/**
 * Phones, and tablets either way up (touch screens under 1200px): the menu slides over the page,
 * so it starts closed and isn't remembered. Laptops keep the fixed menu.
 */
export const MENU_OVER_PAGE = '(max-width:899.95px), (max-width:1199.95px) and (pointer:coarse)';
const isSmallScreen = () => window.matchMedia(MENU_OVER_PAGE).matches;

export const SidebarProvider = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (isSmallScreen()) return false;
    try {
      const saved = localStorage.getItem('sgc_sidebar_open');
      return saved !== null ? JSON.parse(saved) : true;
    } catch {
      return true;
    }
  });

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      if (isSmallScreen()) return next;
      try {
        localStorage.setItem('sgc_sidebar_open', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return (
    <SidebarContext.Provider value={{ sidebarOpen, setSidebarOpen, toggleSidebar }}>
      {children}
    </SidebarContext.Provider>
  );
};

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider');
  }
  return context;
};

export default SidebarContext;
