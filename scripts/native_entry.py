import multiprocessing

if __name__ == "__main__":
    multiprocessing.freeze_support()
    from openlife.desktop import main

    main()
